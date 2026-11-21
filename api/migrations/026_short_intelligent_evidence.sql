BEGIN;
CREATE TABLE IF NOT EXISTS short_intelligent_evidence (
 project_id UUID NOT NULL REFERENCES short_projects(id) ON DELETE CASCADE,
 cache_key CHAR(64) NOT NULL,
 result JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(project_id,cache_key)
);
COMMIT;
