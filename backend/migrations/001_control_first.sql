-- Phase 1 only: isolated PostgreSQL data contracts. No SQLite/native migration.
-- IDs are supplied by callers. Run once through a versioned migration runner.
-- JSON documents are additionally validated by the shared deterministic schemas.
-- Ownership FKs prevent cross-owner references; they are NOT request authorization.
BEGIN;

CREATE TABLE users (
    id uuid PRIMARY KEY,
    document jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT users_document_object CHECK (jsonb_typeof(document) = 'object')
);

CREATE TABLE coach_links (
    id uuid PRIMARY KEY,
    coach_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    athlete_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    status text NOT NULL DEFAULT 'pending',
    document jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT coach_links_distinct_people CHECK (coach_id <> athlete_id),
    CONSTRAINT coach_links_status CHECK (status IN ('pending', 'active', 'revoked')),
    CONSTRAINT coach_links_document_object CHECK (jsonb_typeof(document) = 'object'),
    CONSTRAINT coach_links_pair UNIQUE (coach_id, athlete_id)
);

CREATE TABLE workouts (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    version integer NOT NULL,
    status text NOT NULL DEFAULT 'completed',
    streams jsonb NOT NULL DEFAULT '{}'::jsonb,
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT workouts_owner_identity UNIQUE (owner_id, id),
    CONSTRAINT workouts_version CHECK (version > 0),
    CONSTRAINT workouts_status CHECK (status = 'completed'),
    CONSTRAINT workouts_streams_object CHECK (jsonb_typeof(streams) = 'object'),
    -- Stream names are extensible. Missing readings are null, never invented zero.
    CONSTRAINT workouts_stream_arrays CHECK (
        (
            NOT jsonb_path_exists(streams, 'strict $.* ? (@.type() != "array")', '{}'::jsonb, true)
            AND NOT jsonb_path_exists(streams, 'strict $.*[*] ? (@.type() != "number" && @.type() != "null")', '{}'::jsonb, true)
        ) IS TRUE
    ),
    CONSTRAINT workouts_document_envelope CHECK (
        (
        jsonb_typeof(document) = 'object'
        AND document ?& ARRAY['schema_version', 'id', 'owner_id', 'version', 'status', 'streams']
        AND document->'schema_version' = '1'::jsonb
        AND jsonb_typeof(document->'id') = 'string'
        AND (document->>'id')::uuid = id
        AND jsonb_typeof(document->'owner_id') = 'string'
        AND (document->>'owner_id')::uuid = owner_id
        AND document->'version' = to_jsonb(version)
        AND document->'status' = to_jsonb(status)
        AND document->'streams' = streams
        ) IS TRUE
    )
);

CREATE TABLE scheduled_workouts (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    version integer NOT NULL,
    status text NOT NULL DEFAULT 'draft',
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT scheduled_workouts_owner_identity UNIQUE (owner_id, id),
    CONSTRAINT scheduled_workouts_version CHECK (version > 0),
    CONSTRAINT scheduled_workouts_status CHECK (status IN ('draft', 'scheduled', 'completed', 'cancelled')),
    CONSTRAINT scheduled_workouts_document_envelope CHECK (
        (
        jsonb_typeof(document) = 'object'
        AND document ?& ARRAY['schema_version', 'id', 'owner_id', 'version', 'status']
        AND document->'schema_version' = '1'::jsonb
        AND jsonb_typeof(document->'id') = 'string'
        AND (document->>'id')::uuid = id
        AND jsonb_typeof(document->'owner_id') = 'string'
        AND (document->>'owner_id')::uuid = owner_id
        AND document->'version' = to_jsonb(version)
        AND document->'status' = to_jsonb(status)
        ) IS TRUE
    )
);

CREATE TABLE training_rules (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    version integer NOT NULL,
    status text NOT NULL DEFAULT 'draft',
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT training_rules_owner_identity UNIQUE (owner_id, id),
    CONSTRAINT training_rules_version CHECK (version > 0),
    CONSTRAINT training_rules_status CHECK (status IN ('draft', 'active', 'paused', 'archived')),
    CONSTRAINT training_rules_document_envelope CHECK (
        (
        jsonb_typeof(document) = 'object'
        AND document ?& ARRAY['schema_version', 'id', 'owner_id', 'version', 'status']
        AND document->'schema_version' = '1'::jsonb
        AND jsonb_typeof(document->'id') = 'string'
        AND (document->>'id')::uuid = id
        AND jsonb_typeof(document->'owner_id') = 'string'
        AND (document->>'owner_id')::uuid = owner_id
        AND document->'version' = to_jsonb(version)
        AND document->'status' = to_jsonb(status)
        ) IS TRUE
    )
);

CREATE TABLE rule_proposals (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    rule_id uuid NOT NULL,
    workout_id uuid NOT NULL,
    version integer NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT rule_proposals_owner_identity UNIQUE (owner_id, id),
    CONSTRAINT rule_proposals_owned_rule FOREIGN KEY (owner_id, rule_id)
        REFERENCES training_rules(owner_id, id) ON DELETE RESTRICT,
    CONSTRAINT rule_proposals_owned_workout FOREIGN KEY (owner_id, workout_id)
        REFERENCES workouts(owner_id, id) ON DELETE RESTRICT,
    CONSTRAINT rule_proposals_version CHECK (version > 0),
    CONSTRAINT rule_proposals_status CHECK (status IN ('pending', 'approved', 'overridden')),
    CONSTRAINT rule_proposals_document_envelope CHECK (
        (
        jsonb_typeof(document) = 'object'
        AND document ?& ARRAY['schema_version', 'id', 'owner_id', 'version', 'status', 'rule_id', 'workout_id']
        AND document->'schema_version' = '1'::jsonb
        AND jsonb_typeof(document->'id') = 'string'
        AND (document->>'id')::uuid = id
        AND jsonb_typeof(document->'owner_id') = 'string'
        AND (document->>'owner_id')::uuid = owner_id
        AND document->'version' = to_jsonb(version)
        AND document->'status' = to_jsonb(status)
        AND jsonb_typeof(document->'rule_id') = 'string'
        AND (document->>'rule_id')::uuid = rule_id
        AND jsonb_typeof(document->'workout_id') = 'string'
        AND (document->>'workout_id')::uuid = workout_id
        ) IS TRUE
    )
);

CREATE TABLE dashboard_modules (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    version integer NOT NULL,
    status text NOT NULL DEFAULT 'draft',
    visibility text NOT NULL DEFAULT 'private',
    locked_widget_ids text[] NOT NULL DEFAULT ARRAY[]::text[],
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT dashboard_modules_owner_identity UNIQUE (owner_id, id),
    CONSTRAINT dashboard_modules_version CHECK (version > 0),
    CONSTRAINT dashboard_modules_status CHECK (status IN ('draft', 'active', 'archived')),
    CONSTRAINT dashboard_modules_visibility CHECK (visibility IN ('private', 'coach_template')),
    CONSTRAINT dashboard_modules_document_envelope CHECK (
        (
        jsonb_typeof(document) = 'object'
        AND document ?& ARRAY['schema_version', 'id', 'owner_id', 'version', 'status', 'visibility', 'locked_widget_ids']
        AND document->'schema_version' = '1'::jsonb
        AND jsonb_typeof(document->'id') = 'string'
        AND (document->>'id')::uuid = id
        AND jsonb_typeof(document->'owner_id') = 'string'
        AND (document->>'owner_id')::uuid = owner_id
        AND document->'version' = to_jsonb(version)
        AND document->'status' = to_jsonb(status)
        AND document->'visibility' = to_jsonb(visibility)
        AND document->'locked_widget_ids' = to_jsonb(locked_widget_ids)
        ) IS TRUE
    )
);

CREATE TABLE dashboard_versions (
    id uuid PRIMARY KEY,
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    dashboard_id uuid NOT NULL,
    version integer NOT NULL,
    document jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT dashboard_versions_owner_identity UNIQUE (owner_id, id),
    CONSTRAINT dashboard_versions_owned_dashboard FOREIGN KEY (owner_id, dashboard_id)
        REFERENCES dashboard_modules(owner_id, id) ON DELETE RESTRICT,
    CONSTRAINT dashboard_versions_sequence UNIQUE (owner_id, dashboard_id, version),
    CONSTRAINT dashboard_versions_positive CHECK (version > 0),
    CONSTRAINT dashboard_versions_document_envelope CHECK (
        (
        jsonb_typeof(document) = 'object'
        AND document ?& ARRAY['schema_version', 'id', 'owner_id', 'version', 'status', 'visibility', 'locked_widget_ids']
        AND document->'schema_version' = '1'::jsonb
        -- A snapshot is a DashboardModule; its ID is the dashboard, not the history row.
        AND jsonb_typeof(document->'id') = 'string'
        AND (document->>'id')::uuid = dashboard_id
        AND jsonb_typeof(document->'owner_id') = 'string'
        AND (document->>'owner_id')::uuid = owner_id
        AND document->'version' = to_jsonb(version)
        AND document->'status' IN ('"draft"'::jsonb, '"active"'::jsonb, '"archived"'::jsonb)
        AND document->'visibility' IN ('"private"'::jsonb, '"coach_template"'::jsonb)
        AND jsonb_typeof(document->'locked_widget_ids') = 'array'
        ) IS TRUE
    )
);

CREATE INDEX coach_links_athlete_status ON coach_links(athlete_id, status);
CREATE INDEX workouts_owner_created ON workouts(owner_id, created_at DESC);
CREATE INDEX scheduled_workouts_owner_status ON scheduled_workouts(owner_id, status);
CREATE INDEX training_rules_owner_status ON training_rules(owner_id, status);
CREATE INDEX rule_proposals_owner_status ON rule_proposals(owner_id, status);
CREATE INDEX rule_proposals_owned_rule_lookup ON rule_proposals(owner_id, rule_id);
CREATE INDEX rule_proposals_owned_workout_lookup ON rule_proposals(owner_id, workout_id);
CREATE INDEX dashboard_modules_owner_status ON dashboard_modules(owner_id, status);
-- A later transactional dashboard writer retains the most recent five snapshots.
-- Do not cap the version number at five or delete history via an insert trigger here.
CREATE INDEX dashboard_versions_recent ON dashboard_versions(owner_id, dashboard_id, version DESC);

COMMIT;
