-- Requests sorted for the Requests page: one environment's newest rows first.
-- Replaces `requests`, whose sort key can't be changed in place.
-- Ticket: NV-9678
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

-- Copies every row that pods on the old image still write to `requests`.
CREATE MATERIALIZED VIEW IF NOT EXISTS requests_to_requests_v2_mv
TO requests_v2
AS SELECT
  id, created_at, path, url, url_pattern, hostname, status_code, method,
  transaction_id, ip, user_agent, request_body, response_body, user_id,
  organization_id, environment_id, auth_type, duration_ms, expires_at, source
FROM requests;
