export type UserRole = 'super_admin' | 'admin' | 'user';
export type UserStatus = 'active' | 'inactive' | 'banned';
export type FrontendType = 'federation' | 'web-component' | 'iframe';
export type EventScope = 'public' | 'user' | 'admin';

export interface UserRow {
  id: number;
  email: string;
  password: string;
  display_name: string;
  avatar: string | null;
  global_role: UserRole;
  status: UserStatus;
  last_login_at: Date | string | null;
  remember_token?: string | null;
  created_at?: Date | string | null;
  updated_at?: Date | string | null;
}

export interface SafeUserRow {
  id: number;
  email: string;
  display_name: string;
  avatar: string | null;
  global_role: UserRole;
  status: UserStatus;
  last_login_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ModuleRow {
  id: number;
  module_id: string;
  name: string;
  frontend_type: FrontendType;
  remote_entry_url: string;
  backend_url: string | null;
  health_url: string | null;
  webhook_url: string | null;
  secret_key_encrypted: string | null;
  secret_key_preview: string | null;
  is_active: boolean | number;
  is_default_home: boolean | number;
  requires_auth: boolean | number;
  allowed_events: string[] | string | null;
  allowed_scopes: string[] | string | null;
  subscribed_events: string[] | string | null;
  created_at?: Date | string | null;
  updated_at?: Date | string | null;
}

export interface SerializedModule {
  id: number;
  module_id: string;
  name: string;
  frontend_type: FrontendType;
  remote_entry_url: string;
  url: string;
  backend_url: string | null;
  health_url: string | null;
  webhook_url: string | null;
  secret_key_preview: string | null;
  has_secret: boolean;
  is_active: boolean;
  is_default_home: boolean;
  requires_auth: boolean;
  allowed_events: string[] | null;
  allowed_scopes: string[] | null;
  subscribed_events: string[] | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ExtensionRow {
  id: number;
  identifier: string;
  name: string;
  slot: string | null;
  entry_url: string | null;
  is_active: boolean | number;
  created_at?: Date | string | null;
  updated_at?: Date | string | null;
}

export interface SerializedExtension {
  id: number;
  identifier: string;
  name: string;
  slot: string | null;
  entry_url: string | null;
  is_active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface RefreshTokenRow {
  id: number;
  user_id: number;
  family_id: string;
  token_hash: string;
  expires_at: Date | string;
  rotated_at: Date | string | null;
  revoked_at: Date | string | null;
  ip_address: string | null;
  created_at: Date | string;
}

export interface SiteConfig {
  site_name: string;
  site_tagline: string;
  maintenance_mode: boolean;
  public_nav: Array<{ label: string; module_id: string }>;
}

export interface JwtPayload {
  iss: string;
  sub: string;
  user_id: number;
  uuid?: string;
  jti: string;
  email: string;
  display_name: string;
  avatar?: string | null;
  role: UserRole;
  global_role: UserRole;
  typ?: string;
  aud?: string;
  module_id?: string;
  iat: number;
  iat_ms: number;
  exp: number;
}
