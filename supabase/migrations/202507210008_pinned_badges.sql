-- ============================================
-- SKDQUEST PINNED BADGES
-- Adds profiles.pinned_badges for the Profile
-- page clean rebuild (max. 3 showcased badges).
-- Run after 202507210007_rpc_security_fixes.sql
-- ============================================

-- Lencana yang disematkan di Profil (ID numerik, sama dengan
-- ALL_BADGES_DATA di src/pages/Profile.tsx: 1-6).
-- Terpisah dari profiles.badges (riwayat pencapaian) agar
-- pencapaian yang sudah diperoleh tidak pernah tertimpa.
ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS pinned_badges INTEGER[] NOT NULL DEFAULT '{}'::INTEGER[];

-- Batasi isi ke ID lencana yang dikenal (1-6) bila memungkinkan.
-- CHECK pada array memakai subquery tidak didukung, jadi validasi
-- maks. 3 dan hanya lencana yang sudah terbuka dilakukan di aplikasi.
COMMENT ON COLUMN public.profiles.pinned_badges IS
  'ID lencana pencapaian yang disematkan di Profil (maks. 3, hanya yang sudah terbuka).';
