-- Theseus schema v1 (ADR 0003, 0008, 0009). Insert-only tables are marked.
CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE organisations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organisations(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  roles JSONB NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organisations(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Insert-only.
CREATE TABLE repository_snapshots (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organisations(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  content_id TEXT NOT NULL,
  source_name TEXT NOT NULL,
  manifest_hash TEXT NOT NULL,
  file_count INTEGER NOT NULL,
  total_bytes BIGINT NOT NULL,
  excluded_count INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE discovery_jobs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL REFERENCES repository_snapshots(id),
  status TEXT NOT NULL,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE analysis_reports (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL UNIQUE REFERENCES repository_snapshots(id),
  complete BOOLEAN NOT NULL,
  summary JSONB NOT NULL,
  ir_blob TEXT NOT NULL,
  analyzer TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE code_symbols (
  snapshot_id TEXT NOT NULL REFERENCES repository_snapshots(id),
  symbol_id TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  status TEXT NOT NULL,
  analyzer TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, symbol_id)
);

CREATE TABLE code_relations (
  snapshot_id TEXT NOT NULL REFERENCES repository_snapshots(id),
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  line INTEGER NOT NULL,
  status TEXT NOT NULL,
  analyzer TEXT NOT NULL
);
CREATE INDEX code_relations_snapshot ON code_relations(snapshot_id, kind);

CREATE TABLE dependencies (
  snapshot_id TEXT NOT NULL REFERENCES repository_snapshots(id),
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  ecosystem TEXT NOT NULL,
  scope TEXT NOT NULL,
  source TEXT NOT NULL
);

CREATE TABLE findings (
  snapshot_id TEXT NOT NULL REFERENCES repository_snapshots(id),
  rule_id TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  path TEXT NOT NULL,
  line INTEGER NOT NULL,
  snippet TEXT NOT NULL,
  remediation TEXT NOT NULL
);

CREATE TABLE transformation_jobs (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organisations(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  snapshot_id TEXT NOT NULL REFERENCES repository_snapshots(id),
  status TEXT NOT NULL,
  pack_id TEXT NOT NULL,
  pack_version TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  profile_version TEXT NOT NULL,
  plan JSONB NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  cancel_requested BOOLEAN NOT NULL DEFAULT false,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE transformation_changes (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES transformation_jobs(id),
  path TEXT NOT NULL,
  new_path TEXT NOT NULL,
  before_hash TEXT NOT NULL,
  after_hash TEXT NOT NULL,
  recipes JSONB NOT NULL,
  manual JSONB NOT NULL,
  ai JSONB NOT NULL,
  untyped_parameters INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE verification_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES transformation_jobs(id),
  report JSONB NOT NULL,
  gates_passed BOOLEAN NOT NULL,
  runner TEXT NOT NULL,
  isolated BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Insert-only.
CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES transformation_jobs(id),
  kind TEXT NOT NULL CHECK (kind IN ('plan', 'changes')),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  comment TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE REFERENCES transformation_jobs(id),
  branch TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  patch_blob TEXT NOT NULL,
  bundle_blob TEXT NOT NULL,
  provenance_blob TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Insert-only, hash-chained (ADR 0009).
CREATE TABLE audit_events (
  seq BIGSERIAL PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  org_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  data JSONB NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
