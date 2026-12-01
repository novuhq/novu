import { BadRequestException } from '@nestjs/common';
import {
  DelayTypeEnum,
  FilterParts,
  FilterPartTypeEnum,
  getTemplateVariables,
  IFieldFilterPart,
  IMustacheVariable,
  ITriggerReservedVariable,
  ReservedVariablesMap,
  StepTypeEnum,
  TemplateSystemVariables,
  TemplateVariableTypeEnum,
  TriggerContextTypeEnum,
  TriggerReservedVariables,
} from '@novu/shared';
import Handlebars from 'handlebars';
import { NotificationStep } from '../value-objects';

export class ContentService {
  replaceVariables(content: string, variables: { [key: string]: string }) {
    if (!content) return content;
    let modifiedContent = content;

    for (const key in variables) {
      if (!variables.hasOwnProperty(key)) continue;
      modifiedContent = modifiedContent.replace(new RegExp(`{{${this.escapeForRegExp(key)}}}`, 'g'), variables[key]);
    }

    return modifiedContent;
  }

  extractVariables(content: string): IMustacheVariable[] {
    if (!content) return [];

    if (typeof content !== 'string') {
      throw new BadRequestException('Failed to extract variables');
    }

    try {
      const ast: hbs.AST.Program = Handlebars.parseWithoutProcessing(content);

      return getTemplateVariables(ast.body);
    } catch (e) {
      throw new BadRequestException('Failed to extract variables');
    }
  }

  extractMessageVariables(messages: NotificationStep[]): {
    variables: IMustacheVariable[];
    reservedVariables: ITriggerReservedVariable[];
  } {
    const variables: IMustacheVariable[] = [];
    const reservedVariables: ITriggerReservedVariable[] = [];

    for (const text of this.messagesTextIterator(messages)) {
      const extractedVariables = this.extractVariables(text);
      const extractedReservedVariables = this.extractReservedVariables(extractedVariables);

      reservedVariables.push(...extractedReservedVariables);
      variables.push(...extractedVariables);
    }

    variables.push(...this.extractStepVariables(messages));

    return {
      variables: [
        ...new Map(
          variables.filter((item) => !this.isSystemVariable(item.name)).map((item) => [item.name, item])
        ).values(),
      ],
      reservedVariables: [...new Map(reservedVariables.map((item) => [item.type, item])).values()],
    };
  }

  extractStepVariables(messages: NotificationStep[]): IMustacheVariable[] {
    const variables: IMustacheVariable[] = [];

    for (const message of messages) {
      if (message.filters) {
        const filters = Array.isArray(message.filters) ? message.filters : [];
        const filteredVariables = filters.flatMap((filter) => {
          const filteredChildren = this.filterChildren(filter.children);

          const mappedChildren = filteredChildren.map((item: IFieldFilterPart) => {
            return {
              name: item.field,
              type: TemplateVariableTypeEnum.STRING,
            };
          });

          return mappedChildren;
        });

        variables.push(...filteredVariables);
      }

      if (
        message.metadata &&
        'type' in message.metadata &&
        message.metadata.type === DelayTypeEnum.SCHEDULED &&
        'delayPath' in message.metadata &&
        message.metadata.delayPath
      ) {
        variables.push({
          name: message.metadata.delayPath,
          type: TemplateVariableTypeEnum.STRING,
        });
      }

      if (message.template?.type === StepTypeEnum.DIGEST) {
        if (message.metadata && 'digestKey' in message.metadata && message.metadata.digestKey) {
          variables.push({
            name: message.metadata.digestKey,
            type: TemplateVariableTypeEnum.STRING,
          });
        }
      }
    }

    return variables;
  }

  extractReservedVariables(variables: IMustacheVariable[]): ITriggerReservedVariable[] {
    const reservedVariables: ITriggerReservedVariable[] = [];

    const reservedVariableTypes = variables
      .filter((item) => this.isReservedVariable(item.name))
      .map((item) => this.getVariableNamePrefix(item.name));

    const triggerContextTypes = Array.from(new Set(reservedVariableTypes)) as TriggerContextTypeEnum[];

    triggerContextTypes.forEach((variable) => {
      reservedVariables.push({
        type: variable,
        variables: ReservedVariablesMap[variable],
      });
    });

    return reservedVariables;
  }

  extractSubscriberMessageVariables(messages: NotificationStep[]): string[] {
    const variables: string[] = [];

    const hasSmsMessage = !!messages.find((i) => i.template?.type === StepTypeEnum.SMS);
    if (hasSmsMessage) {
      variables.push('phone');
    }

    const hasEmailMessage = !!messages.find((i) => i.template?.type === StepTypeEnum.EMAIL);
    if (hasEmailMessage) {
      variables.push('email');
    }

    return Array.from(new Set(variables));
  }

  private *messagesTextIterator(messages: NotificationStep[]): Generator<string> {
    for (const message of messages) {
      if (message.template) {
        yield* this.templateTextIterator(message.template);
      }
    }
  }

  private *templateTextIterator(template: NonNullable<NotificationStep['template']>): Generator<string> {
    if (template.type === StepTypeEnum.IN_APP) {
      yield template.content as string;

      if (template.cta?.data?.url) {
        yield template.cta.data.url;
      }
    } else if (template.type === StepTypeEnum.SMS) {
      yield template.content as string;
    } else if (template.type === StepTypeEnum.PUSH) {
      yield template.content as string;
      yield template.title as string;
    } else if (Array.isArray(template.content)) {
      yield template.subject || '';

      for (const block of template.content) {
        yield block.url || '';
        yield block.content;
      }
    } else if (typeof template.content === 'string') {
      yield template.content;
    }
  }

  private isSystemVariable(variableName: string): boolean {
    return TemplateSystemVariables.includes(this.getVariableNamePrefix(variableName));
  }

  private getVariableNamePrefix(variableName: string): string {
    return variableName.includes('.') ? variableName.split('.')[0] : variableName;
  }

  private isReservedVariable(variableName: string): boolean {
    return TriggerReservedVariables.includes(this.getVariableNamePrefix(variableName));
  }

  private escapeForRegExp(content: string) {
    return content.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // $& means the whole matched string
  }

  buildMessageVariables(
    commandPayload: Record<string, unknown>,
    subscriberPayload: Record<string, unknown>
  ): Record<string, unknown> {
    const messageVariables: Record<string, unknown> = { ...commandPayload };

    return this.combineObjects(messageVariables, subscriberPayload, 'subscriber');
  }

  private combineObjects(
    messageVariables: Record<string, unknown>,
    subscriberPayload: Record<string, unknown>,
    subscriberString = ''
  ): Record<string, unknown> {
    const newMessageVariables: Record<string, unknown> = { ...messageVariables };

    Object.keys(subscriberPayload).forEach((key) => {
      const newKey = subscriberString === '' ? key : `${subscriberString}.${key}`;
      newMessageVariables[newKey] = subscriberPayload[key];
    });

    return newMessageVariables;
  }

  private isIFieldFilterPart(item: FilterParts): item is IFieldFilterPart {
    return item.on === FilterPartTypeEnum.PAYLOAD;
  }
  private filterChildren(children: FilterParts[]): IFieldFilterPart[] {
    return (children || []).filter(this.isIFieldFilterPart);
  }
}
