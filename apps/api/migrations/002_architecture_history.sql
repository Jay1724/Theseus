-- Architecture map and Git history (ADR 0011).
ALTER TABLE repository_snapshots ADD COLUMN git_manifest_hash TEXT;

CREATE TABLE architectures (
  snapshot_id TEXT PRIMARY KEY REFERENCES repository_snapshots(id),
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE git_histories (
  snapshot_id TEXT PRIMARY KEY REFERENCES repository_snapshots(id),
  status TEXT NOT NULL,
  head TEXT,
  branch TEXT,
  commit_count INTEGER NOT NULL DEFAULT 0,
  truncated BOOLEAN NOT NULL DEFAULT false,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE git_commits (
  snapshot_id TEXT NOT NULL REFERENCES repository_snapshots(id),
  seq INTEGER NOT NULL,
  sha TEXT NOT NULL,
  parents JSONB NOT NULL,
  author TEXT NOT NULL,
  authored_at TIMESTAMPTZ NOT NULL,
  message TEXT NOT NULL,
  files JSONB NOT NULL,
  components JSONB NOT NULL,
  systems JSONB NOT NULL,
  files_truncated BOOLEAN NOT NULL,
  PRIMARY KEY (snapshot_id, sha)
);
CREATE INDEX git_commits_order ON git_commits(snapshot_id, seq);
