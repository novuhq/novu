import { Logger, LoggerService } from '@nestjs/common';

export interface IOptions {
  logger?: LoggerService;
  timestamp?: boolean;
}

const DEFAULT_OPTIONS: IOptions = {
  timestamp: true,
};

type AsyncMethod<TArgs extends unknown[], TResult> = (...args: TArgs) => Promise<TResult>;

/**
 * Logs, at debug level, which method ran, how long it took and whether it threw. Its arguments and result stay off the
 * log: they carry customer data and secrets.
 */
export const LogDecorator = (options = DEFAULT_OPTIONS) => {
  return <TArgs extends unknown[], TResult>(
    target: object,
    propertyName: string,
    descriptor: TypedPropertyDescriptor<AsyncMethod<TArgs, TResult>>
  ): void => {
    const className = target.constructor.name;
    const logger = options.logger || new Logger(className);
    const method = descriptor.value;

    descriptor.value = async function (this: object, ...args: TArgs): Promise<TResult> {
      const startTime = Date.now();
      let failed = false;

      try {
        return await method.apply(this, args);
      } catch (error) {
        failed = true;

        throw error;
      } finally {
        logger.debug(
          {
            executionTimeMs: options.timestamp ? Date.now() - startTime : undefined,
            failed,
          },
          `"${className}.${propertyName}" ${failed ? 'failed' : 'completed'}`
        );
      }
    };
  };
};
