import type { LayoutDtoV0, LayoutResponseDto } from '@novu/application-generic';
import type { LayoutEntity } from '@novu/dal';
import { AuditResourceTypeEnum, IAuditEventResource } from '@novu/shared';

/** A layout in the audit log, named as the dashboard names it. */
export function layoutResource(layout: {
  _id?: string;
  identifier?: string;
  layoutId?: string;
  name?: string;
}): IAuditEventResource {
  return {
    type: AuditResourceTypeEnum.LAYOUT,
    id: layout._id ?? '',
    identifier: layout.layoutId ?? layout.identifier,
    name: layout.name,
  };
}

/**
 * A v1 layout as the audit log compares it. Being the default is left out: a change of default layout is recorded
 * as its own action.
 */
export function layoutV1AuditView(layout: LayoutEntity | LayoutDtoV0) {
  return {
    name: layout.name,
    identifier: layout.identifier,
    description: layout.description,
    content: layout.content,
    variables: layout.variables,
  };
}

/** A layout as the v2 editor saves it: its name, translations switch and content. */
export function layoutAuditView(layout: LayoutResponseDto) {
  return {
    name: layout.name,
    identifier: layout.layoutId,
    isTranslationEnabled: layout.isTranslationEnabled,
    controls: layout.controls?.values,
  };
}
