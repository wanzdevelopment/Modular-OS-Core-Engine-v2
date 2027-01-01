import type { Knex } from 'knex';

const TABLES = [
  'refresh_tokens',
  'user_notifications',
  'site_settings',
  'audit_logs',
  'extensions_registry',
  'modules_registry',
  'users',
];

/**
 * Idempotent cross-DB migration compatible with MySQL 8.0, MariaDB 11.4, PostgreSQL 16,
 * and pre-existing Laravel-migrated schemas.
 */
export async function runMigrations(db: Knex): Promise<void> {
  if (!(await db.schema.hasTable('users'))) {
    await db.schema.createTable('users', (t) => {
      t.bigIncrements('id').primary();
      t.string('email', 255).notNullable().unique();
      t.string('password', 255).notNullable();
      t.string('display_name', 255).notNullable();
      t.string('avatar', 255).nullable();
      t.enum('global_role', ['super_admin', 'admin', 'user']).notNullable().defaultTo('user');
      t.enum('status', ['active', 'inactive', 'banned']).notNullable().defaultTo('active');
      t.timestamp('last_login_at').nullable();
      t.string('remember_token', 100).nullable();
      t.timestamps(false, false);
    });
  }

  if (!(await db.schema.hasTable('modules_registry'))) {
    await db.schema.createTable('modules_registry', (t) => {
      t.bigIncrements('id').primary();
      t.string('module_id', 100).notNullable().unique();
      t.string('name', 150).notNullable();
      t.enum('frontend_type', ['federation', 'web-component', 'iframe']).notNullable().defaultTo('iframe');
      t.string('remote_entry_url', 500).notNullable();
      t.string('backend_url', 500).nullable();
      t.string('health_url', 500).nullable();
      t.string('webhook_url', 500).nullable();
      t.text('secret_key_encrypted').nullable();
      t.string('secret_key_preview', 32).nullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.boolean('is_default_home').notNullable().defaultTo(false);
      t.boolean('requires_auth').notNullable().defaultTo(false);
      t.json('allowed_events').nullable();
      t.json('allowed_scopes').nullable();
      t.json('subscribed_events').nullable();
      t.timestamps(false, false);
    });
  } else {
    const missingCols: Array<[string, (t: Knex.AlterTableBuilder) => void]> = [
      ['backend_url', (t) => t.string('backend_url', 500).nullable()],
      ['health_url', (t) => t.string('health_url', 500).nullable()],
      ['webhook_url', (t) => t.string('webhook_url', 500).nullable()],
      ['allowed_events', (t) => t.json('allowed_events').nullable()],
      ['allowed_scopes', (t) => t.json('allowed_scopes').nullable()],
      ['subscribed_events', (t) => t.json('subscribed_events').nullable()],
    ];
    for (const [col, add] of missingCols) {
      if (!(await db.schema.hasColumn('modules_registry', col))) {
        await db.schema.alterTable('modules_registry', add);
      }
    }
  }

  if (!(await db.schema.hasTable('extensions_registry'))) {
    await db.schema.createTable('extensions_registry', (t) => {
      t.bigIncrements('id').primary();
      t.string('identifier', 255).notNullable().unique();
      t.string('name', 255).notNullable();
      t.string('slot', 50).nullable();
      t.string('entry_url', 500).nullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(false, false);
    });
  } else {
    if (!(await db.schema.hasColumn('extensions_registry', 'slot'))) {
      await db.schema.alterTable('extensions_registry', (t) => t.string('slot', 50).nullable());
    }
    if (!(await db.schema.hasColumn('extensions_registry', 'entry_url'))) {
      await db.schema.alterTable('extensions_registry', (t) => t.string('entry_url', 500).nullable());
    }
  }

  if (!(await db.schema.hasTable('audit_logs'))) {
    await db.schema.createTable('audit_logs', (t) => {
      t.bigIncrements('id').primary();
      t.bigInteger('actor_user_id').unsigned().nullable();
      t.string('actor_email', 150).nullable();
      t.string('action', 80).notNullable().index();
      t.string('target_type', 40).notNullable();
      t.string('target_id', 100).notNullable();
      t.json('metadata').nullable();
      t.string('ip_address', 45).nullable();
      t.timestamp('created_at').notNullable().index();
    });
  }

  if (!(await db.schema.hasTable('site_settings'))) {
    await db.schema.createTable('site_settings', (t) => {
      t.string('key', 100).primary();
      t.json('value').nullable();
      t.timestamp('updated_at').nullable();
    });
  }

  if (!(await db.schema.hasTable('user_notifications'))) {
    await db.schema.createTable('user_notifications', (t) => {
      t.bigIncrements('id').primary();
      t.bigInteger('user_id').unsigned().notNullable().index();
      t.string('title', 150).notNullable();
      t.text('message').notNullable();
      t.string('type', 20).notNullable().defaultTo('info');
      t.timestamp('read_at').nullable();
      t.timestamp('created_at').notNullable().index();
    });
  }

  if (!(await db.schema.hasTable('refresh_tokens'))) {
    await db.schema.createTable('refresh_tokens', (t) => {
      t.bigIncrements('id').primary();
      t.bigInteger('user_id').unsigned().notNullable().index();
      t.string('family_id', 36).notNullable().index();
      t.string('token_hash', 64).notNullable().unique();
      t.timestamp('expires_at').notNullable().index();
      t.timestamp('rotated_at').nullable();
      t.timestamp('revoked_at').nullable();
      t.string('ip_address', 45).nullable();
      t.timestamp('created_at').notNullable();
    });
  }
}

export async function migrateFresh(db: Knex): Promise<void> {
  for (const table of TABLES) {
    await db.schema.dropTableIfExists(table);
  }
  await runMigrations(db);
}
