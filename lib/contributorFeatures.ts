import { sql } from "@/lib/db";

let creatorSchemaReady: Promise<void> | null = null;
let messagingSchemaReady: Promise<void> | null = null;

export function ensureCreatorSchema() {
  if (!creatorSchemaReady) creatorSchemaReady = (async () => {
  // Runtime DDL is expensive on serverless Postgres. Most deployments already
  // have the creator schema, so verify its required shape in one catalog round
  // trip before running the full compatibility migration below.
  const schemaState = await sql`
    WITH required_columns(table_name, column_name) AS (
      SELECT split_part(item, '.', 1), split_part(item, '.', 2)
      FROM unnest(ARRAY[
        'creator_posts.id', 'creator_posts.user_id', 'creator_posts.business_id', 'creator_posts.body', 'creator_posts.media_url', 'creator_posts.media_type', 'creator_posts.created_at', 'creator_posts.updated_at',
        'creator_post_likes.post_id', 'creator_post_likes.user_id', 'creator_post_likes.business_id',
        'creator_post_comments.id', 'creator_post_comments.post_id', 'creator_post_comments.user_id', 'creator_post_comments.business_id', 'creator_post_comments.body', 'creator_post_comments.created_at',
        'creator_post_reposts.post_id', 'creator_post_reposts.user_id', 'creator_post_reposts.business_id',
        'creator_post_views.post_id', 'creator_post_views.viewer_id', 'creator_post_views.business_id',
        'creator_post_bookmarks.post_id', 'creator_post_bookmarks.user_id', 'creator_post_bookmarks.business_id',
        'creator_follows.follower_id', 'creator_follows.creator_id',
        'creator_post_comments.post_id', 'creator_comment_reactions.comment_id', 'creator_comment_reactions.user_id', 'creator_comment_reactions.business_id',
        'creator_muted_users.user_id', 'creator_muted_users.muted_user_id',
        'creator_business_follows.business_id', 'creator_business_follows.creator_id',
        'creator_business_followers.business_id', 'creator_business_followers.follower_id',
        'creator_business_muted_users.business_id', 'creator_business_muted_users.muted_user_id',
        'users.bio', 'users.avatar_url', 'users.website', 'users.location', 'users.occupation',
        'businesses.id', 'businesses.name', 'contributor_premium_subscriptions.user_id', 'contributor_premium_subscriptions.business_id', 'contributor_premium_subscriptions.status', 'contributor_premium_subscriptions.starts_at', 'contributor_premium_subscriptions.ends_at', 'contributor_premium_subscriptions.is_permanent'
      ]) AS item
    )
    SELECT NOT EXISTS (
      SELECT 1 FROM required_columns r
      WHERE NOT EXISTS (
        SELECT 1 FROM information_schema.columns c
        WHERE c.table_schema = current_schema()
          AND c.table_name = r.table_name
          AND c.column_name = r.column_name
      )
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = current_schema()
        AND indexname IN (
          'creator_post_likes_post_idx',
          'creator_post_reposts_post_idx',
          'creator_post_views_post_idx'
        )
        AND indexdef NOT LIKE '%(post_id)%'
    ) AND (
      SELECT COUNT(*) FROM pg_indexes
      WHERE schemaname = current_schema()
        AND indexname IN (
          'creator_post_likes_post_idx',
          'creator_post_reposts_post_idx',
          'creator_post_views_post_idx'
        )
    ) = 3 AND NOT EXISTS (
      SELECT 1 FROM (VALUES
        ('creator_posts', 'creator_posts_one_author_check'),
        ('creator_posts', 'creator_posts_body_or_media_check'),
        ('creator_post_likes', 'creator_post_likes_actor_check'),
        ('creator_post_views', 'creator_post_views_actor_check'),
        ('creator_post_reposts', 'creator_post_reposts_actor_check'),
        ('creator_post_bookmarks', 'creator_post_bookmarks_actor_check'),
        ('creator_post_comments', 'creator_post_comments_actor_check'),
        ('creator_comment_reactions', 'creator_comment_reactions_actor_check')
      ) AS required_constraints(table_name, constraint_name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_constraint pc
        JOIN pg_class c ON c.oid = pc.conrelid
        WHERE c.relname = required_constraints.table_name
          AND pc.conname = required_constraints.constraint_name
      )
    ) AS ready
  `;
  if (schemaState[0]?.ready) return;
  const creatorSchemaQueries = [];
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_posts (
      id BIGSERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1200),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_posts_created_idx ON creator_posts(created_at DESC)`);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_posts_user_idx ON creator_posts(user_id, created_at DESC)`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_posts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_posts ADD COLUMN IF NOT EXISTS media_url TEXT`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_posts ADD COLUMN IF NOT EXISTS media_type TEXT`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_posts ALTER COLUMN user_id DROP NOT NULL`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_posts ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_posts_business_idx ON creator_posts(business_id, created_at DESC) WHERE business_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'creator_posts_one_author_check' AND conrelid = 'creator_posts'::regclass) THEN
      ALTER TABLE creator_posts ADD CONSTRAINT creator_posts_one_author_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL));
    END IF;
  END $$`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN
    ALTER TABLE creator_posts DROP CONSTRAINT IF EXISTS creator_posts_body_check;
    ALTER TABLE creator_posts DROP CONSTRAINT IF EXISTS creator_posts_body_or_media_check;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'creator_posts_body_or_media_check'
        AND conrelid = 'creator_posts'::regclass
    ) THEN
      ALTER TABLE creator_posts ADD CONSTRAINT creator_posts_body_or_media_check
        CHECK ((char_length(body) BETWEEN 1 AND 1200) OR media_url IS NOT NULL);
    END IF;
  END $$`);
  creatorSchemaQueries.push(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT ''`);
  creatorSchemaQueries.push(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT`);
  creatorSchemaQueries.push(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS website TEXT`);
  creatorSchemaQueries.push(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS location TEXT`);
  creatorSchemaQueries.push(sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS occupation TEXT`);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_post_likes (
      post_id BIGINT NOT NULL REFERENCES creator_posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, user_id)
    )
  `);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_likes DROP CONSTRAINT IF EXISTS creator_post_likes_pkey`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_likes ALTER COLUMN user_id DROP NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_likes_user_unique ON creator_post_likes(post_id, user_id) WHERE user_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_likes ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_likes_business_unique ON creator_post_likes(post_id, business_id) WHERE business_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_post_likes_post_idx ON creator_post_likes(post_id)`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='creator_post_likes_actor_check' AND conrelid='creator_post_likes'::regclass) THEN ALTER TABLE creator_post_likes ADD CONSTRAINT creator_post_likes_actor_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL)); END IF; END $$`);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_post_views (
      post_id BIGINT NOT NULL REFERENCES creator_posts(id) ON DELETE CASCADE,
      viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      first_viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, viewer_id)
    )
  `);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_views DROP CONSTRAINT IF EXISTS creator_post_views_pkey`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_views ALTER COLUMN viewer_id DROP NOT NULL`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_views ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_views_user_unique ON creator_post_views(post_id, viewer_id) WHERE viewer_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_views_business_unique ON creator_post_views(post_id, business_id) WHERE business_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_post_views_post_idx ON creator_post_views(post_id)`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='creator_post_views_actor_check' AND conrelid='creator_post_views'::regclass) THEN ALTER TABLE creator_post_views ADD CONSTRAINT creator_post_views_actor_check CHECK ((viewer_id IS NOT NULL AND business_id IS NULL) OR (viewer_id IS NULL AND business_id IS NOT NULL)); END IF; END $$`);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_follows (
      follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (follower_id, creator_id),
      CHECK (follower_id <> creator_id)
    )
  `);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_post_comments (
      id BIGSERIAL PRIMARY KEY,
      post_id BIGINT NOT NULL REFERENCES creator_posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_post_comments_idx ON creator_post_comments(post_id, created_at)`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_comments ALTER COLUMN user_id DROP NOT NULL`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_comments ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='creator_post_comments_actor_check' AND conrelid='creator_post_comments'::regclass) THEN ALTER TABLE creator_post_comments ADD CONSTRAINT creator_post_comments_actor_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL)); END IF; END $$`);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_comment_reactions (
      comment_id BIGINT NOT NULL REFERENCES creator_post_comments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (comment_id, user_id)
    )
  `);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_comment_reactions DROP CONSTRAINT IF EXISTS creator_comment_reactions_pkey`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_comment_reactions ALTER COLUMN user_id DROP NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_comment_reactions_user_unique ON creator_comment_reactions(comment_id, user_id) WHERE user_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_comment_reactions ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_comment_reactions_business_unique ON creator_comment_reactions(comment_id, business_id) WHERE business_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='creator_comment_reactions_actor_check' AND conrelid='creator_comment_reactions'::regclass) THEN ALTER TABLE creator_comment_reactions ADD CONSTRAINT creator_comment_reactions_actor_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL)); END IF; END $$`);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_comment_reactions_comment_idx ON creator_comment_reactions(comment_id)`);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_post_reposts (
      post_id BIGINT NOT NULL REFERENCES creator_posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, user_id)
    )
  `);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_reposts DROP CONSTRAINT IF EXISTS creator_post_reposts_pkey`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_reposts ALTER COLUMN user_id DROP NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_reposts_user_unique ON creator_post_reposts(post_id, user_id) WHERE user_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_reposts ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_reposts_business_unique ON creator_post_reposts(post_id, business_id) WHERE business_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE INDEX IF NOT EXISTS creator_post_reposts_post_idx ON creator_post_reposts(post_id)`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='creator_post_reposts_actor_check' AND conrelid='creator_post_reposts'::regclass) THEN ALTER TABLE creator_post_reposts ADD CONSTRAINT creator_post_reposts_actor_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL)); END IF; END $$`);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_post_bookmarks (
      post_id BIGINT NOT NULL REFERENCES creator_posts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (post_id, user_id)
    )
  `);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_bookmarks DROP CONSTRAINT IF EXISTS creator_post_bookmarks_pkey`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_bookmarks ALTER COLUMN user_id DROP NOT NULL`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_bookmarks_user_unique ON creator_post_bookmarks(post_id, user_id) WHERE user_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`ALTER TABLE creator_post_bookmarks ADD COLUMN IF NOT EXISTS business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE`);
  creatorSchemaQueries.push(sql`CREATE UNIQUE INDEX IF NOT EXISTS creator_post_bookmarks_business_unique ON creator_post_bookmarks(post_id, business_id) WHERE business_id IS NOT NULL`);
  creatorSchemaQueries.push(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='creator_post_bookmarks_actor_check' AND conrelid='creator_post_bookmarks'::regclass) THEN ALTER TABLE creator_post_bookmarks ADD CONSTRAINT creator_post_bookmarks_actor_check CHECK ((user_id IS NOT NULL AND business_id IS NULL) OR (user_id IS NULL AND business_id IS NOT NULL)); END IF; END $$`);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_muted_users (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      muted_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, muted_user_id),
      CHECK (user_id <> muted_user_id)
    )
  `);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_business_follows (
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (business_id, creator_id)
    )
  `);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_business_followers (
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (business_id, follower_id)
    )
  `);
  creatorSchemaQueries.push(sql`
    CREATE TABLE IF NOT EXISTS creator_business_muted_users (
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      muted_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (business_id, muted_user_id)
    )
  `);
  await sql.transaction(creatorSchemaQueries);
  })().catch((error) => { creatorSchemaReady = null; throw error; });
  return creatorSchemaReady;
}

export function ensureMessagingSchema() {
  if (!messagingSchemaReady) messagingSchemaReady = (async () => {
  await sql`
    CREATE TABLE IF NOT EXISTS contributor_conversations (
      id BIGSERIAL PRIMARY KEY,
      participant_low INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      participant_high INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT contributor_conversation_distinct_users CHECK (participant_low < participant_high),
      CONSTRAINT contributor_conversation_pair_unique UNIQUE (participant_low, participant_high)
    )
  `;
  await sql`ALTER TABLE contributor_conversations ADD COLUMN IF NOT EXISTS initiated_by INTEGER REFERENCES users(id) ON DELETE SET NULL`;
  await sql`ALTER TABLE contributor_conversations ADD COLUMN IF NOT EXISTS source_post_id BIGINT`;
  await sql`ALTER TABLE contributor_conversations ADD COLUMN IF NOT EXISTS request_status TEXT NOT NULL DEFAULT 'accepted'`;
  await sql`ALTER TABLE contributor_conversations ADD COLUMN IF NOT EXISTS hidden_by_low BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`ALTER TABLE contributor_conversations ADD COLUMN IF NOT EXISTS hidden_by_high BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`
    CREATE TABLE IF NOT EXISTS contributor_user_blocks (
      blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (blocker_id, blocked_id),
      CHECK (blocker_id <> blocked_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS contributor_messages (
      id BIGSERIAL PRIMARY KEY,
      conversation_id BIGINT NOT NULL REFERENCES contributor_conversations(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      read_at TIMESTAMPTZ
    )
  `;
  await sql`ALTER TABLE contributor_messages ADD COLUMN IF NOT EXISTS attachment_url TEXT`;
  await sql`ALTER TABLE contributor_messages ADD COLUMN IF NOT EXISTS attachment_type TEXT`;
  await sql`ALTER TABLE contributor_messages ADD COLUMN IF NOT EXISTS attachment_name TEXT`;
  await sql`ALTER TABLE contributor_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ`;
  await sql`ALTER TABLE contributor_messages ADD COLUMN IF NOT EXISTS reply_to_id BIGINT REFERENCES contributor_messages(id) ON DELETE SET NULL`;
  await sql`CREATE INDEX IF NOT EXISTS contributor_messages_conversation_idx ON contributor_messages(conversation_id, created_at)`;
  await sql`CREATE TABLE IF NOT EXISTS contributor_message_reactions (
    message_id BIGINT NOT NULL REFERENCES contributor_messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id, emoji)
  )`;
  })().catch((error) => { messagingSchemaReady = null; throw error; });
  return messagingSchemaReady;
}
