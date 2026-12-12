import {
  CHArray,
  CHDateTime64,
  CHLowCardinality,
  CHString,
  CHUInt16,
  CHUInt32,
  ClickhouseSchema,
  InferClickhouseSchemaType,
} from 'clickhouse-schema';
import { Prettify } from '../../../utils/prettify.type';

export const TABLE_NAME = 'requests_v2';

/**
 * Must stay identical to the CREATE TABLE in apps/api/migrations/clickhouse-migrations/8_create_requests_v2.sql.
 * Local and test runs create the table from this constant; production uses the migration. `clickhouse-schema`
 * can't express the INDEX clauses or the MATERIALIZED column.
 */
export const REQUESTS_V2_DDL = `
CREATE TABLE IF NOT EXISTS requests_v2
(
  id              String,
  created_at      DateTime64(3, 'UTC'),
  path            String,
  url             String,
  url_pattern     LowCardinality(String),
  hostname        String,
  status_code     UInt16,
  method          LowCardinality(String),
  transaction_id  String,
  -- Filled by ClickHouse on every insert: a bulk trigger's ids, split, so one id is found by index.
  transaction_ids Array(String) MATERIALIZED splitByChar(',', transaction_id),
  ip              String,
  user_agent      String,
  request_body    String,
  response_body   String,
  user_id         String,
  organization_id String,
  environment_id  String,
  auth_type       LowCardinality(String),
  duration_ms     UInt32,
  expires_at      DateTime64(3, 'UTC'),
  source          LowCardinality(String) DEFAULT 'http',
  api_key_last4   String DEFAULT '',
  INDEX idx_id id TYPE bloom_filter(0.01) GRANULARITY 1,
  INDEX idx_transaction_ids transaction_ids TYPE bloom_filter(0.01) GRANULARITY 1
)
ENGINE = MergeTree
-- By expiry month, not creation month: rows that expire together share a part, so a part is dropped
-- soon after its rows expire, even when organizations keep rows for different numbers of days.
PARTITION BY toYYYYMM(expires_at)
ORDER BY (organization_id, environment_id, created_at)
TTL toDateTime(expires_at)
SETTINGS ttl_only_drop_parts = 1;
`;

/** Column types for the row type and query parameters. The table itself is REQUESTS_V2_DDL. */
const schemaDefinition = {
  id: { type: CHString() },
  created_at: { type: CHDateTime64(3, 'UTC') },
  path: { type: CHString() },
  url: { type: CHString() },
  url_pattern: { type: CHLowCardinality(CHString()) },
  hostname: { type: CHString() },
  status_code: { type: CHUInt16() },
  method: { type: CHLowCardinality(CHString()) },
  transaction_id: { type: CHString() },
  transaction_ids: { type: CHArray(CHString()) },
  ip: { type: CHString() },
  user_agent: { type: CHString() },
  request_body: { type: CHString() },
  response_body: { type: CHString() },
  user_id: { type: CHString() },
  organization_id: { type: CHString() },
  environment_id: { type: CHString() },
  auth_type: { type: CHLowCardinality(CHString()) },
  duration_ms: { type: CHUInt32() },
  expires_at: { type: CHDateTime64(3, 'UTC') },
  source: { type: CHLowCardinality(CHString()) },
  api_key_last4: { type: CHString() },
};

export const ORDER_BY: (keyof typeof schemaDefinition)[] = ['organization_id', 'environment_id', 'created_at'];

export const requestLogSchema = new ClickhouseSchema(schemaDefinition, { table_name: TABLE_NAME });

export type RequestLogComplex = InferClickhouseSchemaType<typeof requestLogSchema>;

/**
 * `transaction_ids` is optional: ClickHouse fills it from `transaction_id` and leaves it out of `SELECT *`, so rows
 * never carry it. It is in the schema so queries can filter on it (`whereHas('transaction_ids', id)`).
 */
export type RequestLog = Prettify<
  Omit<RequestLogComplex, 'transaction_ids'> & Partial<Pick<RequestLogComplex, 'transaction_ids'>>
>;

/**
 * How a logged request came in, not which endpoint it hit. `http` marks a request to the NestJS HTTP API;
 * `inbound_email` marks inbound mail processed by the worker; `agent_webhook` marks a chat platform's webhook to an
 * agent (Slack, Teams, Telegram, WhatsApp, …).
 */
export const RequestLogSourceEnum = {
  HTTP: 'http',
  INBOUND_EMAIL: 'inbound_email',
  AGENT_WEBHOOK: 'agent_webhook',
} as const;

export type RequestLogSource = (typeof RequestLogSourceEnum)[keyof typeof RequestLogSourceEnum];
