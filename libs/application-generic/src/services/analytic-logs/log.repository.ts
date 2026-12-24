import { FeatureFlagsKeysEnum } from '@novu/shared';
import { ClickhouseSchema, InferClickhouseSchemaType } from 'clickhouse-schema';
import { addDays } from 'date-fns';
import { PinoLogger } from 'nestjs-pino';
import { env } from '../../config/env';
import { generateObjectId } from '../../utils/generate-id';
import { Prettify } from '../../utils/prettify.type';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { ClickHouseService, InsertOptions } from './clickhouse.service';
import { ClickHouseBatchService } from './clickhouse-batch.service';

// Define operators as const assertion to maintain literal types
const CLICKHOUSE_OPERATORS = [
  '=',
  '==',
  '!=',
  '<>',
  '<=',
  '>=',
  '<',
  '>',
  'LIKE',
  'NOT LIKE',
  'ILIKE',
  'IN',
  'NOT IN',
  'GLOBAL IN',
  'GLOBAL NOT IN',
  'IS NULL',
  'IS NOT NULL',
  'has',
  'hasAny',
  'hasAll',
] as const;

// Define array operators that require array values
const ARRAY_OPERATORS = ['IN', 'NOT IN', 'GLOBAL IN', 'GLOBAL NOT IN', 'hasAny', 'hasAll'] as const;
type ArrayOperators = (typeof ARRAY_OPERATORS)[number];

// Define null operators that don't require values
type NullOperators = 'IS NULL' | 'IS NOT NULL';

// Generate the type from the const array - this ensures single source of truth
export type ClickhouseOperator = (typeof CLICKHOUSE_OPERATORS)[number];

// Export the array for runtime validation
export const ALLOWED_OPERATORS: readonly ClickhouseOperator[] = CLICKHOUSE_OPERATORS;

const LIMIT_MAX_THRESHOLD = 1000;
export const ORDER_DIRECTION = ['ASC', 'DESC'];

export type OrCondition<T> = {
  $or: WhereCondition<T>[];
};

export type EnforcedContext = {
  environmentId: string;
};

type ConditionValue<T, K extends keyof T, O extends ClickhouseOperator> = O extends NullOperators
  ? never
  : O extends ArrayOperators
    ? T[K][]
    : T[K];

export type FieldCondition<T, K extends keyof T, O extends ClickhouseOperator> = O extends NullOperators
  ? {
      field: K;
      operator: O;
    }
  : {
      field: K;
      operator: O;
      value: ConditionValue<T, K, O>;
    };

type WhereCondition<T> = FieldCondition<T, keyof T, ClickhouseOperator> | OrCondition<T>;

export interface EnforcedWhere<T> {
  enforced: EnforcedContext;
  conditions?: WhereCondition<T>[];
}

// For system operations that need to bypass tenant enforcement (logged for monitoring)
export interface UnsafeWhere<T> {
  conditions: WhereCondition<T>[];
  __unsafe: true; // Explicit opt-in to bypass enforcement
}

export type Where<T> = EnforcedWhere<T> | UnsafeWhere<T>;

// biome-ignore lint/suspicious/noExplicitAny: any schema; its row type comes from InferClickhouseSchemaType
export type SchemaKeys<T extends ClickhouseSchema<any>> = keyof InferClickhouseSchemaType<T>;

// biome-ignore lint/suspicious/noExplicitAny: a narrower schema type breaks the Pick<TEnhancedType, ...> in find()
export abstract class LogRepository<TSchema extends ClickhouseSchema<any>, TEnhancedType> {
  readonly table: string;
  readonly identifierPrefix: string;

  constructor(
    protected readonly clickhouseService: ClickHouseService,
    protected readonly logger: PinoLogger,
    protected readonly schema: TSchema,
    protected readonly schemaOrderBy: SchemaKeys<TSchema>[],
    protected readonly featureFlagsService: FeatureFlagsService,
    protected readonly batchService?: ClickHouseBatchService
  ) {
    void this.initialize();
  }

  private async initialize() {
    if (env.NODE_ENV !== 'local' && env.NODE_ENV !== 'test') {
      return;
    }

    try {
      await this.clickhouseService.exec({ query: this.getCreateTableQuery() });
      console.log('Table created', this.table);
    } catch (error) {
      this.logger.error('Failed to create ClickHouse table', error);
    }
  }

  /**
   * Local and test runs create the table from this; production uses the migrations. Override it for a table the
   * schema can't express. The base constructor calls it, so an override must not read instance fields.
   */
  protected getCreateTableQuery(): string {
    return this.schema.GetCreateTableQuery();
  }

  private getColumnType(column: string): string {
    return this.schema.schema[column]?.type?.toString() || 'String';
  }

  private isArrayColumn(column: string): boolean {
    const typeString = this.getColumnType(column);
    return typeString.startsWith('Array(');
  }

  private validateColumnName(columnName: SchemaKeys<TSchema>): void {
    if (!columnName || typeof columnName !== 'string') {
      throw new Error('Invalid column name: must be a non-empty string');
    }

    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(columnName)) {
      throw new Error(`Invalid column name format: ${columnName}`);
    }

    if (!this.schema.schema[columnName]) {
      throw new Error(`Column '${columnName}' does not exist in schema`);
    }
  }

  private validateOperator(operator: ClickhouseOperator): void {
    if (!ALLOWED_OPERATORS.includes(operator)) {
      throw new Error(`Invalid operator: ${operator}. Allowed operators: ${ALLOWED_OPERATORS.join(', ')}`);
    }
  }

  protected async getExpirationDate(context?: {
    organizationId?: string;
    environmentId?: string;
    userId?: string;
  }): Promise<Date> {
    try {
      const expirationDays = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.LOG_EXPIRATION_DAYS_NUMBER,
        defaultValue: 100,
        organization: context?.organizationId ? { _id: context.organizationId } : undefined,
        environment: context?.environmentId ? { _id: context.environmentId } : undefined,
        user: context?.userId ? { _id: context.userId } : undefined,
      });

      return addDays(new Date(), expirationDays);
    } catch (error) {
      this.logger.warn(
        { error: error instanceof Error ? error.message : 'Unknown error' },
        'Failed to fetch log expiration days from LaunchDarkly, falling back to 100 days'
      );

      return addDays(new Date(), 100);
    }
  }

  protected buildWhereClause(where: Where<TEnhancedType>): {
    clause: string;
    params: Record<string, unknown>;
  } {
    // Cast enhanced type to raw schema type only at this lowest level
    // biome-ignore lint/plugin: TEnhancedType is an unconstrained generic, unrelated to the schema's inferred row type
    const rawWhere = where as unknown as Where<InferClickhouseSchemaType<TSchema>>;
    let allConditions: WhereCondition<InferClickhouseSchemaType<TSchema>>[] = [];

    if ('__unsafe' in rawWhere) {
      this.logger.warn(
        {
          table: this.table,
          conditionsCount: rawWhere.conditions.length,
        },
        'Using unsafe WHERE clause without tenant enforcement'
      );
      allConditions = rawWhere.conditions;
    } else {
      const enforcedConditions = this.buildEnforcedConditions(rawWhere.enforced);
      allConditions = [...enforcedConditions, ...(rawWhere.conditions || [])];
    }

    return this.buildWhereClauseFromConditions(allConditions);
  }

  private buildEnforcedConditions(enforced: EnforcedContext): WhereCondition<InferClickhouseSchemaType<TSchema>>[] {
    const condition = {
      field: 'environment_id' as keyof InferClickhouseSchemaType<TSchema>,
      operator: '=' as const,
      value: enforced.environmentId,
    };

    const conditions: WhereCondition<InferClickhouseSchemaType<TSchema>>[] = [condition];

    return conditions;
  }

  private buildWhereClauseFromConditions(conditions: WhereCondition<InferClickhouseSchemaType<TSchema>>[]): {
    clause: string;
    params: Record<string, unknown>;
  } {
    const params: Record<string, unknown> = {};
    let paramIndex = 0;

    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Existing complexity is outside this change.
    const buildSingleCondition = (condition: WhereCondition<InferClickhouseSchemaType<TSchema>>): string => {
      // Handle OR conditions
      if ('$or' in condition) {
        if (!Array.isArray(condition.$or)) {
          throw new Error('$or condition must contain an array of conditions');
        }

        const orClauses = condition.$or.map((orCondition) => buildSingleCondition(orCondition));
        return `(${orClauses.join(' OR ')})`;
      }

      // Handle structured conditions {field, operator, value}
      if (!('field' in condition) || !('operator' in condition)) {
        throw new Error('Each condition must have field and operator properties');
      }

      const { field, operator } = condition;
      const value = 'value' in condition ? condition.value : undefined;
      this.validateColumnName(field as SchemaKeys<TSchema>);
      this.validateOperator(operator);

      // NULL operators don't need values
      const nullOperators: NullOperators[] = ['IS NULL', 'IS NOT NULL'];
      if (nullOperators.includes(operator as NullOperators)) {
        return `${String(field)} ${operator}`;
      }

      // For non-NULL operators, value is required
      if (!nullOperators.includes(operator as NullOperators) && (value === null || value === undefined)) {
        throw new Error(`Invalid value for column '${String(field)}': value cannot be null or undefined`);
      }

      const paramName = `param_${paramIndex}_${String(field).replace(/[^a-zA-Z0-9]/g, '')}`;
      paramIndex++;
      params[paramName] = value;

      const paramType = this.getParamType(String(field), operator, Array.isArray(value));
      const arrayFunctionOperators = ['has', 'hasAny', 'hasAll'];

      // ClickHouse array functions use function syntax: has(array, value)
      if (arrayFunctionOperators.includes(operator)) {
        return `${operator}(${String(field)}, {${paramName}:${paramType}})`;
      }

      return `${String(field)} ${operator} {${paramName}:${paramType}}`;
    };

    const clauses = conditions.map((condition) => buildSingleCondition(condition)).join(' AND ');

    return { clause: clauses ? `WHERE ${clauses}` : '', params };
  }

  private getParamType(column: string, operator: ClickhouseOperator, isArrayValue: boolean): string {
    const columnType = this.getColumnType(column);

    // has(array, value) looks for one element, so its parameter takes the array's element type
    if (operator === 'has' && this.isArrayColumn(column)) {
      return columnType.slice('Array('.length, -1);
    }

    // For array operators with array values, wrap non-array columns with Array()
    // Array columns (e.g., context_keys: Array(String)) should not be double-wrapped
    if (ARRAY_OPERATORS.includes(operator as ArrayOperators) && isArrayValue && !this.isArrayColumn(column)) {
      return `Array(${columnType})`;
    }

    return columnType;
  }

  protected async insert(
    data: Omit<TEnhancedType, 'id' | 'expires_at'> & { id?: string },
    context: {
      organizationId?: string;
      environmentId?: string;
      userId?: string;
    },
    options: InsertOptions
  ): Promise<void> {
    const id: string = data?.id || `${this.identifierPrefix}${generateObjectId()}`;
    const expirationDate = await this.getExpirationDate(context);
    const expiresAt = LogRepository.formatDateTime64(expirationDate);

    const row = { ...data, id, expires_at: expiresAt };

    const shouldUseBatching = await this.shouldUseBatching(context);

    if (shouldUseBatching && this.batchService) {
      const batchConfig = this.getBatchConfig();
      this.batchService.add(this.table, row, {
        maxBatchSize: batchConfig.maxBatchSize,
        flushIntervalMs: batchConfig.flushIntervalMs,
        insertOptions: options,
      });
    } else {
      await this.clickhouseService.insert(this.table, [row], options);
    }
  }

  protected async shouldUseBatching(context: {
    organizationId?: string;
    environmentId?: string;
    userId?: string;
  }): Promise<boolean> {
    if (!this.batchService || !this.clickhouseService.client) {
      return false;
    }

    try {
      const isBatchingEnabled = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_CLICKHOUSE_BATCHING_ENABLED,
        defaultValue: false,
        organization: context.organizationId ? { _id: context.organizationId } : undefined,
        environment: context.environmentId ? { _id: context.environmentId } : undefined,
        user: context.userId ? { _id: context.userId } : undefined,
      });

      return isBatchingEnabled;
    } catch (error) {
      this.logger.warn(
        {
          error: error instanceof Error ? error.message : 'Unknown error',
          table: this.table,
        },
        'Failed to check batching feature flag, falling back to direct insert'
      );

      return false;
    }
  }

  protected getBatchConfig(): { maxBatchSize: number; flushIntervalMs: number } {
    const tableName = this.table.toUpperCase();
    const defaultMaxBatchSize = 500;
    const defaultFlushIntervalMs = 3000; // 3 seconds

    // biome-ignore lint/plugin: reads <TABLE>_BATCH_SIZE by table name, documented in env.schema.ts
    const maxBatchSizeEnv = process.env[`${tableName}_BATCH_SIZE`];
    const parsedMaxBatchSize = maxBatchSizeEnv ? parseInt(maxBatchSizeEnv, 10) : defaultMaxBatchSize;
    const maxBatchSize =
      Number.isFinite(parsedMaxBatchSize) && parsedMaxBatchSize > 0 ? parsedMaxBatchSize : defaultMaxBatchSize;

    // biome-ignore lint/plugin: reads <TABLE>_FLUSH_INTERVAL_MS by table name, documented in env.schema.ts
    const flushIntervalMsEnv = process.env[`${tableName}_FLUSH_INTERVAL_MS`];
    const parsedFlushIntervalMs = flushIntervalMsEnv ? parseInt(flushIntervalMsEnv, 10) : defaultFlushIntervalMs;
    const flushIntervalMs =
      Number.isFinite(parsedFlushIntervalMs) && parsedFlushIntervalMs > 0
        ? parsedFlushIntervalMs
        : defaultFlushIntervalMs;

    return { maxBatchSize, flushIntervalMs };
  }

  protected async insertMany(
    data: Omit<TEnhancedType, 'id' | 'expires_at'>[],
    context: {
      organizationId?: string;
      environmentId?: string;
      userId?: string;
    },
    options: InsertOptions
  ): Promise<void> {
    const ids = data.map((_item) => `${this.identifierPrefix}${generateObjectId()}`);
    const expirationDate = await this.getExpirationDate(context);
    const expiresAt = LogRepository.formatDateTime64(expirationDate);

    const rows = data.map((item, index) => ({ ...item, id: ids[index], expires_at: expiresAt }));

    const shouldUseBatching = await this.shouldUseBatching(context);

    if (shouldUseBatching && this.batchService) {
      const batchConfig = this.getBatchConfig();
      for (const row of rows) {
        this.batchService.add(this.table, row, {
          maxBatchSize: batchConfig.maxBatchSize,
          flushIntervalMs: batchConfig.flushIntervalMs,
          insertOptions: options,
        });
      }
    } else {
      await this.clickhouseService.insert(this.table, rows, options);
    }
  }

  // Overload for column array selection
  async find<T extends readonly (keyof InferClickhouseSchemaType<TSchema>)[]>(options: {
    where: Where<TEnhancedType>;
    limit?: number;
    offset?: number;
    orderBy?: SchemaKeys<TSchema>;
    orderDirection?: 'ASC' | 'DESC';
    useFinal?: boolean;
    select: T;
  }): Promise<{
    data: Prettify<Pick<TEnhancedType, T[number]>>[];
    rows: number;
  }>;

  // Overload for "*" all columns selection
  async find(options: {
    where: Where<TEnhancedType>;
    limit?: number;
    offset?: number;
    orderBy?: SchemaKeys<TSchema>;
    orderDirection?: 'ASC' | 'DESC';
    useFinal?: boolean;
    select: '*';
  }): Promise<{
    data: TEnhancedType[];
    rows: number;
  }>;

  // Implementation
  async find<T extends readonly (keyof InferClickhouseSchemaType<TSchema>)[] | '*'>(options: {
    where: Where<TEnhancedType>;
    limit?: number;
    offset?: number;
    orderBy?: SchemaKeys<TSchema>;
    orderDirection?: 'ASC' | 'DESC';
    useFinal?: boolean;
    select: T;
  }): Promise<{
    data:
      | TEnhancedType[]
      | Prettify<Pick<TEnhancedType, T extends readonly (keyof TEnhancedType)[] ? T[number] : never>>[];
    rows: number;
  }> {
    const { where, limit = 100, offset = 0, orderBy, orderDirection = 'DESC', useFinal = false, select } = options;

    if (limit < 0 || limit > LIMIT_MAX_THRESHOLD) {
      throw new Error(`Limit must be between 0 and ${LIMIT_MAX_THRESHOLD}`);
    }
    if (offset < 0) {
      throw new Error('Offset must be non-negative');
    }

    const { clause, params } = this.buildWhereClause(where);

    if (orderBy) {
      this.validateColumnName(String(orderBy));

      if (!this.schemaOrderBy.includes(orderBy)) {
        this.logger.warn(
          {
            orderBy,
            schemaOrderBy: this.schemaOrderBy,
          },
          `Column '${orderBy as string}' cannot be used for ordering. Available columns: ${this.schemaOrderBy.join(', ')}`
        );
      }
    }

    if (orderDirection && !ORDER_DIRECTION.includes(orderDirection)) {
      throw new Error(`Invalid order direction: ${orderDirection}. Allowed directions: ${ORDER_DIRECTION.join(', ')}`);
    }

    // Build SELECT clause - use provided columns or all columns if "*" is specified
    const selectClause = select === '*' ? '*' : (select as readonly string[]).join(', ');

    const finalModifier = useFinal ? ' FINAL' : '';
    const query = `
      SELECT ${selectClause}
      FROM ${this.table}${finalModifier}
      ${clause}
      ${orderBy ? `ORDER BY ${String(orderBy)} ${orderDirection}` : ''}
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const result = await this.clickhouseService.query({
      query,
      params,
    });

    return result as {
      data: TEnhancedType[] | Pick<TEnhancedType, T extends readonly (keyof TEnhancedType)[] ? T[number] : never>[];
      rows: number;
    };
  }

  // Overload for column array selection
  async findOne<T extends readonly (keyof InferClickhouseSchemaType<TSchema>)[]>(options: {
    where: Where<TEnhancedType>;
    limit?: number;
    offset?: number;
    orderBy?: SchemaKeys<TSchema>;
    orderDirection?: 'ASC' | 'DESC';
    useFinal?: boolean;
    select: T;
  }): Promise<{
    data: Pick<TEnhancedType, T[number]>;
    rows: number;
  }>;

  // Overload for "*" all columns selection
  async findOne(options: {
    where: Where<TEnhancedType>;
    limit?: number;
    offset?: number;
    orderBy?: SchemaKeys<TSchema>;
    orderDirection?: 'ASC' | 'DESC';
    useFinal?: boolean;
    select: '*';
  }): Promise<{
    data: TEnhancedType;
    rows: number;
  }>;

  // Implementation
  async findOne<T extends readonly (keyof InferClickhouseSchemaType<TSchema>)[] | '*'>(options: {
    where: Where<TEnhancedType>;
    limit?: number;
    offset?: number;
    orderBy?: SchemaKeys<TSchema>;
    orderDirection?: 'ASC' | 'DESC';
    useFinal?: boolean;
    select: T;
  }): Promise<{
    data: TEnhancedType | Pick<TEnhancedType, T extends readonly (keyof TEnhancedType)[] ? T[number] : never>;
    rows: number;
  }> {
    // Handle the "*" case explicitly
    if (options.select === '*') {
      const result = await this.find({
        ...options,
        limit: 1,
        select: '*',
      } as Parameters<typeof this.find>[0]);
      return { data: result.data[0], rows: result.rows };
    }

    // Handle the array case
    const result = await this.find({
      ...options,
      limit: 1,
      select: options.select as T extends readonly (keyof InferClickhouseSchemaType<TSchema>)[] ? T : never,
    } as Parameters<typeof this.find>[0]);

    return { data: result.data[0], rows: result.rows };
  }

  async count(options: { where: Where<TEnhancedType>; useFinal?: boolean }): Promise<number> {
    const { where, useFinal = false } = options;
    const finalModifier = useFinal ? ' FINAL' : '';

    const { clause, params } = this.buildWhereClause(where);

    const query = `
      SELECT toInt64(count()) as total
      FROM ${this.table}${finalModifier}
      ${clause}
    `;

    const result = await this.clickhouseService.query<{ total: number | string }>({
      query,
      params,
    });

    const total = result.data[0]?.total;

    return Number(total || 0);
  }

  static formatDateTime64(date: Date) {
    // Use toISOString() to get UTC time, then format for ClickHouse
    const isoString = date.toISOString();

    // Remove the 'Z' suffix since ClickHouse DateTime64 with UTC timezone handles it
    // biome-ignore lint/plugin: rows type DateTime64 columns as Date, but ClickHouse is sent this string
    return isoString.slice(0, -1) as unknown as Date;
  }
}

/**
 * Optional fluent query builder for better ergonomics
 *
 * @example Basic usage with OR conditions:
 * ```typescript
 * // Using the fluent callback approach
 * const query1 = new QueryBuilder<Trace>({ environmentId: 'env123' })
 *   .whereEquals('organization_id', 'org456')
 *   .whereIn('status', ['pending', 'running'])
 *   .or(builder => {
 *     builder
 *       .whereLike('channels', '%email%')
 *       .whereLike('channels', '%sms%');
 *   })
 *   .build();
 *
 * // Using the direct array approach
 * const query2 = new QueryBuilder<Trace>({ environmentId: 'env123' })
 *   .whereEquals('organization_id', 'org456')
 *   .orWhere([
 *     { field: 'priority', operator: '=', value: 'high' },
 *     { field: 'urgent', operator: '=', value: true }
 *   ])
 *   .build();
 *
 * // Both generate ClickHouse SQL with proper parameter binding:
 * // query1: WHERE environment_id = 'env123' AND organization_id = 'org456'
 * //           AND status IN ['pending', 'running']
 * //           AND (channels LIKE '%email%' OR channels LIKE '%sms%')
 * // query2: WHERE environment_id = 'env123' AND organization_id = 'org456'
 * //           AND (priority = 'high' OR urgent = true)
 * ```
 *
 * @example Real-world usage (from GetWorkflowRuns use case):
 * ```typescript
 * const queryBuilder = new QueryBuilder<Trace>({ environmentId: 'env123' })
 *   .whereEquals('organization_id', 'org456')
 *   .whereIn('status', ['completed', 'failed'])
 *   .whereGreaterThanOrEqual('created_at', new Date('2024-01-01'))
 *   .orWhere(
 *     channels.map(channel => ({
 *       field: 'channels',
 *       operator: 'LIKE',
 *       value: `%"${channel}"%`
 *     }))
 *   );
 *
 * const where = queryBuilder.build();
 * const result = await repository.find({ where, limit: 100 });
 *
 * // Generates SQL:
 * // WHERE environment_id = 'env123'
 * //   AND organization_id = 'org456'
 * //   AND status IN ['completed', 'failed']
 * //   AND created_at >= '2024-01-01T00:00:00.000'
 * //   AND (channels LIKE '%"email"%' OR channels LIKE '%"sms"%' OR channels LIKE '%"push"%')
 * ```
 */
export class QueryBuilder<T> {
  private conditions: WhereCondition<T>[] = [];

  constructor(private enforced: EnforcedContext) {}

  where<K extends keyof T, O extends ClickhouseOperator>(
    field: K,
    operator: O,
    value: O extends ArrayOperators ? T[K][] : T[K]
  ): this {
    this.conditions.push({ field, operator, value } as WhereCondition<T>);

    return this;
  }

  whereEquals<K extends keyof T>(field: K, value: T[K]): this {
    return this.where(field, '=', value);
  }

  whereIn<K extends keyof T>(field: K, values: T[K][]): this {
    return this.where(field, 'IN', values);
  }

  whereNotIn<K extends keyof T>(field: K, values: T[K][]): this {
    return this.where(field, 'NOT IN', values);
  }

  whereLike<K extends keyof T>(field: K, value: T[K]): this {
    return this.where(field, 'LIKE', value);
  }

  whereGreaterThan<K extends keyof T>(field: K, value: T[K]): this {
    return this.where(field, '>', value);
  }

  whereGreaterThanOrEqual<K extends keyof T>(field: K, value: T[K]): this {
    return this.where(field, '>=', value);
  }

  whereLessThan<K extends keyof T>(field: K, value: T[K]): this {
    return this.where(field, '<', value);
  }

  whereLessThanOrEqual<K extends keyof T>(field: K, value: T[K]): this {
    return this.where(field, '<=', value);
  }

  whereBetween<K extends keyof T>(field: K, min: T[K], max: T[K]): this {
    this.where(field, '>=', min);
    this.where(field, '<=', max);

    return this;
  }

  /**
   * Check if an array field contains a specific value using ClickHouse has() function
   *
   * @param field Array field to check
   * @param value Single value to look for in the array
   *
   * @example
   * ```typescript
   * // Check if context_keys array contains 'tenant:org-123'
   * queryBuilder.whereHas('context_keys', 'tenant:org-123')
   *
   * // Generates SQL: WHERE has(context_keys, 'tenant:org-123')
   * ```
   */
  whereHas<K extends keyof T>(field: K, value: NonNullable<T[K]> extends readonly (infer U)[] ? U : T[K]): this {
    return this.where(field, 'has', value as T[K]);
  }

  /**
   * Check if an array field contains any of the specified values using ClickHouse hasAny() function
   *
   * @param field Array field to check
   * @param values Array of values to look for (OR logic)
   *
   * @example
   * ```typescript
   * // Check if context_keys contains any of these values
   * queryBuilder.whereHasAny('context_keys', ['tenant:org-123', 'region:us-east-1'])
   *
   * // Generates SQL: WHERE hasAny(context_keys, ['tenant:org-123', 'region:us-east-1'])
   * ```
   */
  whereHasAny<K extends keyof T>(field: K, values: T[K]): this {
    // Type assertion needed because where() expects T[K][] for ArrayOperators,
    // but for array fields T[K] is already an array (e.g., string[])
    return this.where(field, 'hasAny', values as T[K][]);
  }

  /**
   * Check if an array field contains all of the specified values using ClickHouse hasAll() function
   *
   * @param field Array field to check
   * @param values Array of values that must all be present (AND logic)
   *
   * @example
   * ```typescript
   * // Check if context_keys contains all of these values
   * queryBuilder.whereHasAll('context_keys', ['tenant:org-123', 'region:us-east-1'])
   *
   * // Generates SQL: WHERE hasAll(context_keys, ['tenant:org-123', 'region:us-east-1'])
   * ```
   */
  whereHasAll<K extends keyof T>(field: K, values: T[K]): this {
    // Type assertion needed because where() expects T[K][] for ArrayOperators,
    // but for array fields T[K] is already an array (e.g., string[])
    return this.where(field, 'hasAll', values as T[K][]);
  }

  /**
   * Add an OR condition using a callback to build the OR conditions
   *
   * **Use this when:** You need complex, mixed condition types or want to use different
   * query builder methods (whereEquals, whereLike, whereIn, etc.) within the OR group.
   *
   * @param callback Function that receives a new QueryBuilder instance to build OR conditions
   *
   * @example
   * ```typescript
   * const query = new QueryBuilder<Trace>({ environmentId: 'env123' })
   *   .whereEquals('status', 'active')
   *   .or(builder => {
   *     builder
   *       .whereEquals('priority', 'high')
   *       .whereIn('status', ['failed', 'timeout'])
   *       .whereLike('error_message', '%timeout%');
   *   })
   *   .build();
   *
   * // Generates SQL:
   * // WHERE environment_id = 'env123'
   * //   AND status = 'active'
   * //   AND (priority = 'high' OR status IN ['failed', 'timeout'] OR error_message LIKE '%timeout%')
   * ```
   */
  or(callback: (builder: Omit<QueryBuilder<T>, 'build' | 'or'>) => void): this {
    const orBuilder = new QueryBuilder<T>(this.enforced);
    callback(orBuilder);

    if (orBuilder.conditions.length > 0) {
      const orCondition: OrCondition<T> = {
        $or: orBuilder.conditions,
      };
      this.conditions.push(orCondition);
    }

    return this;
  }

  /**
   * Add a simple OR condition with field, operator, and value
   *
   * **Use this when:** You have simple, uniform OR conditions that can be mapped from an array.
   * More performant than or() for simple cases like filtering by multiple channel types.
   *
   * @param orConditions Array of OR conditions to add
   *
   * @example Simple filtering (recommended approach):
   * ```typescript
   * // Filtering by multiple channels
   * const query = new QueryBuilder<Trace>({ environmentId: 'env123' })
   *   .whereEquals('organization_id', 'org456')
   *   .orWhere(
   *     channels.map(channel => ({
   *       field: 'channels',
   *       operator: 'LIKE',
   *       value: `%"${channel}"%`
   *     }))
   *   )
   *   .build();
   * ```
   *
   * @example Multiple status filtering:
   * ```typescript
   * const query = new QueryBuilder<Trace>({ environmentId: 'env123' })
   *   .whereEquals('organization_id', 'org456')
   *   .orWhere([
   *     { field: 'status', operator: '=', value: 'completed' },
   *     { field: 'status', operator: '=', value: 'failed' }
   *   ])
   *   .build();
   *
   * // Generates SQL:
   * // WHERE environment_id = 'env123'
   * //   AND organization_id = 'org456'
   * //   AND (status = 'completed' OR status = 'failed')
   * ```
   *
   * @example Array operators (IN, NOT IN):
   * ```typescript
   * const query = new QueryBuilder<Trace>({ environmentId: 'env123' })
   *   .orWhere([
   *     { field: 'workflow_id', operator: 'IN', value: ['wf1', 'wf2'] },
   *     { field: 'status', operator: '=', value: 'urgent' }
   *   ])
   *   .build();
   *
   * // Generates SQL:
   * // WHERE environment_id = 'env123'
   * //   AND (workflow_id IN ['wf1', 'wf2'] OR status = 'urgent')
   * ```
   */
  orWhere(orConditions: Array<FieldCondition<T, keyof T, ClickhouseOperator>>): this {
    if (orConditions.length > 0) {
      const conditions: WhereCondition<T>[] = orConditions.map((condition) =>
        'value' in condition
          ? ({
              field: condition.field,
              operator: condition.operator,
              value: condition.value,
            } as WhereCondition<T>)
          : ({
              field: condition.field,
              operator: condition.operator,
            } as WhereCondition<T>)
      );

      const orCondition: OrCondition<T> = {
        $or: conditions,
      };
      this.conditions.push(orCondition);
    }

    return this;
  }

  build(): EnforcedWhere<T> {
    return {
      enforced: this.enforced,
      conditions: this.conditions,
    };
  }
}
