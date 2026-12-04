import { vi } from 'vitest';

// Unit tests run without a real .env, so the Supabase client would be null
// and every storage avatar URL would resolve to ''. Stub dummy credentials so
// getPublicUrl() builds real public storage URLs. No network calls are made:
// getPublicUrl only constructs the URL string, and the anon key is a dummy.
vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-anon-key');
