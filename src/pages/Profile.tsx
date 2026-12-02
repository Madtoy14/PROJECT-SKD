import React, { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence, type Variants } from 'framer-motion';
import {
  Swords, Medal, Target, Zap, Trophy, X,
  UserPlus, CheckCircle2, SquarePen, Lock,
  Bot, BarChart2, Settings, Flame, Coins, Star, Handshake, CheckCircle,
  ChevronLeft, ChevronRight
} from 'lucide-react';
import { useDuelMatchmaking } from '../context/DuelContext';
import {
  fetchProfile, updateProfile, supabase, isSupabaseConfigured,
  fetchAvailableCharacters, getUserAnalytics,
  getQuizResultAggregate, type QuizResultAggregate,
} from '../lib/supabase';
import { getFollowCounts, getMutualRivals, unfollowUser, sendFriendRequest } from '../lib/supabaseHelpers';
import type { UserProfile, Character } from '../lib/supabase';
import { ProfileSkeleton } from '../components/LoadingSkeleton';
import PlayerProfileModal from '../components/PlayerProfileModal';
import RankBadge from '../components/RankBadge';
import avatarPdh from '../assets/avatar_pdh.webp';
import { dicebearUrl } from '../lib/constants';
import { getAvatarUrl } from '../lib/avatar';

// Helper: resolve avatar image for a player, falling back to a dicebear avatar
// when the selected character is unknown or Supabase is not configured.
const resolvePlayerAvatar = (selectedAvatarId: string | undefined, chars: Character[], username: string) =>
  getAvatarUrl(selectedAvatarId, chars, dicebearUrl(username));

// lazy-loaded via React.lazy + Suspense.
const ProfileCharts = React.lazy(() => import('../components/ProfileCharts'));

export const getBadgeIcon = (iconName: string) => {
  switch (iconName) {
    case 'check': return <CheckCircle size={24} />;
    case 'flame': return <Flame size={24} />;
    case 'zap': return <Zap size={24} />;
    case 'medal': return <Medal size={24} />;
    case 'trophy': return <Trophy size={24} />;
    case 'handshake': return <Handshake size={24} />;
    default: return <Star size={24} />;
  }
};

const ALL_BADGES_DATA = [
  { id: 1, name: 'Pawang TWK', icon: 'check', desc: 'Total >100 jawaban benar.' },
  { id: 2, name: 'Veteran Silogisme', icon: 'flame', desc: 'Skor Survival >10.' },
  { id: 3, name: 'Speed Runner', icon: 'zap', desc: 'Menyelesaikan >10 Kuis.' },
  { id: 4, name: 'Master TIU', icon: 'medal', desc: 'Total >500 jawaban benar.' },
  { id: 5, name: 'Legendary TKP', icon: 'trophy', desc: 'Menyelesaikan >50 Kuis.' },
  { id: 6, name: 'Dewa Analogi', icon: 'handshake', desc: 'Memenangkan >5 match PvP.' },
];

const SCHOOLS = [
  { id: 'stmkg', name: 'STMKG' },
  { id: 'stan', name: 'PKN STAN' },
  { id: 'ipdn', name: 'IPDN' },
  { id: 'poltekim', name: 'Poltekimipas' },
];

// Target progres untuk cincin "Performa Belajar". Semua diambil dari ambang
// badge yang memang ada di ALL_BADGES_DATA, bukan angka karangan.
const RING_TARGETS = {
  quizzes: 50,   // badge 5: Legendary TKP — >50 kuis
  accuracy: 100, // skala akurasi alami (persen)
  survival: 10,  // badge 2: Veteran Silogisme — skor survival >10
} as const;

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.1 }
  }
};
const itemVariants: Variants = {
  hidden: { y: 20, opacity: 0 },
  visible: {
    y: 0,
    opacity: 1,
    transition: { type: 'spring', stiffness: 100 }
  }
};

// Cincin progres: proporsional terhadap target nyata, bukan bar palsu.
function ProgressRing({
  value, max, label, sublabel, accent,
}: {
  value: number; max: number; label: string; sublabel: string; accent: string;
}) {
  const pct = max > 0 ? Math.min(value / max, 1) : 0;
  const r = 40;
  const circumference = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center justify-center gap-2 h-full">
      <div className="relative w-20 h-20 sm:w-24 sm:h-24 xl:w-26 xl:h-26">
        <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" strokeWidth="8" className="stroke-border" />
          <circle
            cx="50" cy="50" r={r} fill="none" strokeWidth="8" strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - pct)}
            className={accent}
            style={{ transition: 'stroke-dashoffset 1s ease-out' }}
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-lg sm:text-xl xl:text-2xl font-bold font-space text-fg tabular-nums">{value}</span>
        </div>
      </div>
      <div className="text-center leading-tight">
        <div className="text-[10px] xl:text-[11px] font-bold uppercase tracking-wider text-fg-secondary">{label}</div>
        <div className="text-[10px] text-fg-muted font-space">{sublabel}</div>
      </div>
    </div>
  );
}

export default function Profile() {
  const navigate = useNavigate();

  // Profile loading state
  const [availableCharacters, setAvailableCharacters] = useState<Character[]>([]);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<any>(null);
  const [aggregate, setAggregate] = useState<QuizResultAggregate | null>(null);
  // Accuracy & Radar Chart state
  const [akurasi, setAkurasi] = useState<{
    TWK: { correct: number; total: number };
    TWK_total?: number; // legacy fallback if any
    TIU: { correct: number; total: number };
    TKP: { correct: number; total: number };
  }>({
    TWK: { correct: 0, total: 0 },
    TIU: { correct: 0, total: 0 },
    TKP: { correct: 0, total: 0 }
  });

  // Accuracy from profile
  useEffect(() => {
    if (profile?.akurasi) {
      setAkurasi(profile.akurasi as any);
    }
  }, [profile]);

  const getAcc = (cat: 'TWK' | 'TIU' | 'TKP') => {
    const data = akurasi[cat] || { correct: 0, total: 0 };
    return data.total > 0 ? (data.correct / data.total) * 100 : 0;
  };

  const twkAcc = getAcc('TWK') || 60; // fallback for radar viz
  const tiuAcc = getAcc('TIU') || 60;
  const tkpAcc = getAcc('TKP') || 60;

  // Estimasi skor berdasarkan passing grade maksimum: TWK(150), TIU(175), TKP(225)
  const twkScore = Math.round((twkAcc / 100) * 150);
  const tiuScore = Math.round((tiuAcc / 100) * 175);
  const tkpScore = Math.round((tkpAcc / 100) * 225);

  let radarTwk = twkAcc;
  let radarTiu = tiuAcc;
  let radarTkp = tkpAcc;

  if (analytics?.wrongStats) {
    const ws = analytics.wrongStats;
    if (ws.total > 0) {
      radarTwk = Math.max(0, 100 - ((ws.twk / ws.total) * 100));
      radarTiu = Math.max(0, 100 - ((ws.tiu / ws.total) * 100));
      radarTkp = Math.max(0, 100 - ((ws.tkp / ws.total) * 100));
    }
  }

  const radarData = useMemo(() => ({
    labels: ['TWK', 'TIU', 'TKP'],
    datasets: [
      {
        label: 'SKD Mastery',
        data: [radarTwk, radarTiu, radarTkp],
        backgroundColor: 'rgba(243, 160, 76, 0.2)',
        borderColor: '#F3A04C',
        borderWidth: 2,
        pointBackgroundColor: '#F3A04C',
      },
    ],
  }), [radarTwk, radarTiu, radarTkp]);

  const radarOptions = useMemo(() => ({
    scales: {
      r: {
        angleLines: { color: 'rgba(150, 150, 150, 0.2)' },
        grid: { color: 'rgba(150, 150, 150, 0.2)' },
        pointLabels: { color: '#888', font: { size: 11, weight: 'bold' as const } },
        ticks: { display: false, min: 0, max: 100 }
      }
    },
    plugins: { legend: { display: false } },
    maintainAspectRatio: false
  }), []);

  const trendLabels: string[] = useMemo(
    () => analytics?.trend?.labels || [],
    [analytics?.trend?.labels]
  );
  const trendValues: number[] = useMemo(
    () => analytics?.trend?.data || [],
    [analytics?.trend?.data]
  );
  const hasTrend = trendValues.length > 0;
  // Satu observasi saja bukan tren 7 hari — beri tahu pengguna, jangan pura-pura ada garis.
  const limitedTrend = trendValues.length <= 1;

  const lineData = useMemo(() => ({
    labels: hasTrend ? trendLabels : ['Belum ada data'],
    datasets: [
      {
        label: 'Skor Rata-rata',
        data: hasTrend ? trendValues : [],
        borderColor: '#40B43E',
        backgroundColor: 'rgba(64, 180, 62, 0.1)',
        fill: hasTrend,
        tension: 0.4,
        borderWidth: 2,
        pointBackgroundColor: '#40B43E',
        pointRadius: hasTrend ? 4 : 0,
        spanGaps: true,
      }
    ]
  }), [hasTrend, trendLabels, trendValues]);

  // Skor quiz_results memakai satuan poin SKD (TWK maks 150 / TIU 175 / TKP 225).
  // Rentang sumbu dikunci ke satuan itu agar satu observasi tidak jatuh ke domain
  // default -1..1, dan agar garis tren tidak menyesatkan.
  const lineOptions = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    scales: {
      y: {
        beginAtZero: true,
        suggestedMax: 150,
        grid: { color: 'rgba(150, 150, 150, 0.1)' },
        ticks: { color: '#888', font: { size: 11 }, stepSize: 30 }
      },
      x: {
        grid: { display: false },
        ticks: { color: '#888', font: { size: 11 }, maxRotation: 0, autoSkipPadding: 12 }
      }
    },
    plugins: {
      legend: { display: false },
      tooltip: { enabled: hasTrend }
    }
  }), [hasTrend]);

  // Title badges logic
  const checkTitle = (cat: 'TWK' | 'TIU' | 'TKP') => {
    const data = akurasi[cat] || { correct: 0, total: 0 };
    return data.total >= 50 && (data.correct / data.total) >= 0.8;
  };
  const isMasterTwk = checkTitle('TWK');
  const isMasterTiu = checkTitle('TIU');
  const isMasterTkp = checkTitle('TKP');

  // Compute recommendations
  let rekomendasiAI: string;
  const failedCategories: string[] = [];
  if (getAcc('TWK') > 0 && twkScore < 65) failedCategories.push('TWK (Skor < 65)');
  if (getAcc('TIU') > 0 && tiuScore < 80) failedCategories.push('TIU (Skor < 80)');
  if (getAcc('TKP') > 0 && tkpScore < 166) failedCategories.push('TKP (Skor < 166)');

  if (getAcc('TWK') === 0 && getAcc('TIU') === 0 && getAcc('TKP') === 0) {
    rekomendasiAI = 'Mari mulai belajar dengan kuis Latihan Harian, PvP, atau Tryout agar AI kami bisa memetakan kekuatan Anda!';
  } else if (failedCategories.length === 0) {
    rekomendasiAI = 'Luar biasa! Skor akurasi Anda di semua sub-tes telah melampaui passing grade BKN nasional. Pertahankan performa ini dan terus berlatih simulasi CAT!';
  } else {
    rekomendasiAI = `AI merekomendasikan Anda untuk fokus meningkatkan materi pada kategori ${failedCategories.join(', ')} karena saat ini akurasi Anda masih di bawah ambang batas kelulusan nasional BKN.`;
  }
  const { inviteStatus, targetId, sendInvite, resetInviteState, activeDuelRoomId, cancelInvite } = useDuelMatchmaking();

  // Modals state
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isFollowModalOpen, setIsFollowModalOpen] = useState(false);
  const [followModalTab, setFollowModalTab] = useState<'mengikuti' | 'pengikut'>('mengikuti');

  // Form edit states
  const [usernameInput, setUsernameInput] = useState('');
  const [selectedAvatar, setSelectedAvatar] = useState<Character | null>(null);
  const [pinnedBadges, setPinnedBadges] = useState<number[]>([1, 2, 3]);
  const [targetKedinasan, setTargetKedinasan] = useState('IPDN');
  const [friends, setFriends] = useState<any[]>([]);
  const [newFriendName, setNewFriendName] = useState('');

  // Follow stats & Search friend
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [followersList, setFollowersList] = useState<any[]>([]);
  const [followingList, setFollowingList] = useState<any[]>([]);
  const [isFollowListLoading, setIsFollowListLoading] = useState(false);
  const [searchFriendModal, setSearchFriendModal] = useState(false);
  const [searchFriendResult, setSearchFriendResult] = useState<any>(null);
  const [searchFriendError, setSearchFriendError] = useState(false);
  const [isSearchingFriend, setIsSearchingFriend] = useState(false);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  // Dynamic Badges based on Profile
  const dynamicBadges = ALL_BADGES_DATA.map(badge => {
    let unlocked = false;
    if (profile) {
      switch (badge.id) {
        case 1: unlocked = (profile.total_correct_answers || 0) >= 100; break;
        case 2: unlocked = (profile.highest_survival_score || 0) >= 10; break;
        case 3: unlocked = (profile.total_quizzes_completed || 0) >= 10; break;
        case 4: unlocked = (profile.total_correct_answers || 0) >= 500; break;
        case 5: unlocked = (profile.total_quizzes_completed || 0) >= 50; break;
        case 6: unlocked = (profile.total_pvp_wins || 0) >= 5; break;
      }
    }
    return { ...badge, unlocked };
  });

  // Invite toast state
  const [inviteToast, setInviteToast] = useState('');
  const [toastType, setToastType] = useState<'info' | 'success' | 'error'>('info');
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = (msg: string, type: 'info' | 'success' | 'error' = 'info') => {
    setToastType(type);
    setInviteToast(msg);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => setInviteToast(''), 3500);
  };
  useEffect(() => {
    fetchAvailableCharacters().then(chars => {
      // OVERRIDE: Map existing database character IDs (or defaults) to animal avatars 1-10
      const mappedChars: Character[] = Array.from({ length: 10 }, (_, i) => {
        const num = i + 1;
        const existingChar = chars[i];
        return {
          id: existingChar ? existingChar.id : String(num),
          name: `Avatar ${num}`,
          gender: existingChar?.gender ?? 'male',
          image_url: supabase ? supabase.storage.from('avatars').getPublicUrl(`${num}.png`).data.publicUrl : '',
          is_free: existingChar ? existingChar.is_free : (num === 1)
        };
      });
      setAvailableCharacters(mappedChars);

      fetchProfile()
        .then(p => {
          if (!p) return;
          setProfile(p);
          setUsernameInput(p.nickname || p.username);
          setTargetKedinasan(p.target_kedinasan || 'IPDN');

          const currentEquipped =
            mappedChars.find(o => o.id === p.selected_avatar) ||
            mappedChars.find((_, idx) => String(idx + 1) === p.selected_avatar) ||
            mappedChars[0] || null;
          setSelectedAvatar(currentEquipped);

          // Social: tabel friends only (mutual = rival). No dual-write profiles.friends.
          if (isSupabaseConfigured()) {
            getFollowCounts(p.id).then(({ followers, following }) => {
              setFollowersCount(followers);
              setFollowingCount(following);
            });
            getMutualRivals(p.id).then(list => setFriends(list));
            getUserAnalytics(p.id).then(a => setAnalytics(a));
            // Agregat quiz_results (kolom ringan, tanpa questions_json).
            getQuizResultAggregate(p.id).then(setAggregate);
          } else {
            setFriends(p.friends || []);
          }
        })
        .finally(() => setLoading(false));
    });
  }, []);

  // Fetch status online rival dari Supabase berdasarkan last_login
  useEffect(() => {
    if (!isSupabaseConfigured() || friends.length === 0) return;

    const friendIds = friends.map(f => String(f.id));
    supabase!
      .from('profiles')
      .select('id, last_login')
      .in('id', friendIds)
      .then(({ data }) => {
        if (!data) return;
        const now = Date.now();
        const onlineMap: Record<string, boolean> = {};
        data.forEach(p => {
          const lastLogin = p.last_login ? new Date(p.last_login).getTime() : 0;
          onlineMap[p.id] = (now - lastLogin) / (1000 * 60) <= 15;
        });
        setFriends(prev => prev.map(f => ({
          ...f,
          online: onlineMap[String(f.id)] ?? false
        })));
      });
  }, [friends.length]); // run setiap kali jumlah rival berubah
  useEffect(() => {
    if (inviteStatus === 'rejected') {
      const friend = friends.find(f => String(f.id) === targetId);
      showToast(`${friend?.name ?? 'Pemain'} menolak duelmu.`, 'error');
      setTimeout(resetInviteState, 3500);
    } else if (inviteStatus === 'timeout') {
      showToast('Pemain tidak merespons.', 'error');
      setTimeout(resetInviteState, 3500);
    } else if (inviteStatus === 'accepted') {
      const friend = friends.find(f => String(f.id) === targetId);
      showToast(`${friend?.name ?? 'Pemain'} menerima tantanganmu!`, 'success');
      setTimeout(() => {
        const roomId = activeDuelRoomId;
        resetInviteState();
        navigate('/quiz', { state: { mode: 'pvp1v1', opponent: friend?.name, roomId: roomId, isHost: true } });
      }, 1500);
    }
  }, [inviteStatus]);
  const filteredFriends = friends.filter(f =>
    f.name?.toLowerCase().includes(newFriendName.toLowerCase()) ||
    f.username?.toLowerCase().includes(newFriendName.toLowerCase())
  );

  const handleRemoveFriend = async (id: number | string) => {
    const friend = friends.find(f => String(f.id) === String(id));
    if (!profile) return;
    const ok = await unfollowUser(profile.id, String(id));
    if (!ok) {
      showToast('Gagal hapus rival.', 'error');
      return;
    }
    setFriends(prev => prev.filter(f => String(f.id) !== String(id)));
    getFollowCounts(profile.id).then(({ followers, following }) => {
      setFollowersCount(followers);
      setFollowingCount(following);
    });
    showToast(`Berhenti mengikuti ${friend?.name ?? 'Rival'}.`, 'info');
  };

  const refreshSocial = async () => {
    if (!profile) return;
    const [{ followers, following }, rivals] = await Promise.all([
      getFollowCounts(profile.id),
      getMutualRivals(profile.id),
    ]);
    setFollowersCount(followers);
    setFollowingCount(following);
    setFriends(rivals);
  };
  const handleSearchProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const searchVal = newFriendName.trim().replace(/^@/, '');
    if (!searchVal || !profile) return;

    setIsSearchingFriend(true);
    setSearchFriendResult(null);
    setSearchFriendError(false);
    try {
      const { data } = await supabase!
        .from('profiles')
        .select('id, username, score, selected_avatar')
        .ilike('username', searchVal)
        .neq('id', profile.id) // Jangan cari diri sendiri
        .maybeSingle();

      if (data) {
        setSearchFriendResult(data);
      } else {
        setSearchFriendError(true);
      }
    } catch (err) {
      console.error(err);
      setSearchFriendError(true);
    }
    setIsSearchingFriend(false);
  };

  const handleFollowBack = async (targetId: string) => {
    if (!profile) return;
    const ok = await sendFriendRequest(profile.id, targetId);
    if (ok) {
      await refreshSocial();
      showToast('Sekarang mengikuti pemain ini.', 'success');
    } else {
      showToast('Gagal mengikuti pemain.', 'error');
    }
  };

  useEffect(() => {
    if (isFollowModalOpen && profile) {
      setIsFollowListLoading(true);
      const fetchFollowData = async () => {
        try {
          if (followModalTab === 'pengikut') {
            const { data } = await supabase!.from('friends')
              .select('id, user_id, profiles!friends_user_id_fkey(id, username, selected_avatar, score)')
              .eq('friend_id', profile.id)
              .eq('status', 'accepted');
            setFollowersList(data || []);
          } else {
            const { data } = await supabase!.from('friends')
              .select('id, friend_id, profiles!friends_friend_id_fkey(id, username, selected_avatar, score)')
              .eq('user_id', profile.id)
              .eq('status', 'accepted');
            setFollowingList(data || []);
          }
        } catch (err) {
          console.error("Gagal menarik data pertemanan", err);
        } finally {
          setIsFollowListLoading(false);
        }
      };
      fetchFollowData();
    }
  }, [isFollowModalOpen, followModalTab, profile]);

  const togglePinBadge = (id: number) => {
    setPinnedBadges(prev => {
      if (prev.includes(id)) {
        return prev.filter(x => x !== id);
      }
      if (prev.length >= 3) {
        showToast('Maksimal hanya boleh menyematkan 3 lencana!', 'error');
        return prev;
      }
      return [...prev, id];
    });
  };
  const handleSaveProfile = async () => {
    if (!profile || !selectedAvatar) return;

    // Check lock status for avatar
    const isUnlocked = selectedAvatar.is_free || profile.unlocked_avatars?.includes(selectedAvatar.id);
    if (!isUnlocked) {
      showToast(`Kostum "${selectedAvatar.name}" belum dibeli di Toko!`, 'error');
      return;
    }
    const updatedProfile = await updateProfile({
      username: usernameInput || profile.username,
      nickname: usernameInput || profile.nickname,
      selected_avatar: selectedAvatar.id,
      target_kedinasan: targetKedinasan
    });

    setProfile(updatedProfile);
    setIsEditProfileOpen(false);
    showToast('Profil berhasil diperbarui!', 'success');
    if (updatedProfile) {
      window.dispatchEvent(new CustomEvent('skd:profile-updated', { detail: updatedProfile }));
    }
  };
  // Dynamic Level XP Progression
  const levelXPRequired = profile ? profile.level * 1000 : 15000;
  const currentXPProgress = profile ? profile.score % levelXPRequired : 12450;
  const progressPercent = Math.min((currentXPProgress / levelXPRequired) * 100, 100);

  // ── Metrik "Performa Belajar" — semua dihitung dari data nyata ───────────
  const quizzesDone = profile?.total_quizzes_completed || 0;
  const avgAccuracy = Math.round((getAcc('TWK') + getAcc('TIU') + getAcc('TKP')) / 3) || 0;
  const bestSurvival = Math.max(
    profile?.highest_survival_score || 0,
    aggregate?.bestSurvivalScore || 0
  );
  const totalAttempts = aggregate?.totalAttempts ?? quizzesDone;

  // Avatar gallery scroll ref & helper
  const avatarScrollRef = useRef<HTMLDivElement>(null);
  const scrollAvatarCollection = (direction: 'left' | 'right') => {
    avatarScrollRef.current?.scrollBy({
      left: direction === 'left' ? -220 : 220,
      behavior: 'smooth',
    });
  };

  const unlockedAvatarCount = availableCharacters.filter(
    (char) => char.is_free || profile?.unlocked_avatars?.includes(char.id)
  ).length;
  const unlockedBadgesCount = dynamicBadges.filter((badge) => badge.unlocked).length;
  const activeShowcaseUrl =
    selectedAvatar?.image_url ||
    (supabase ? supabase.storage.from('avatars').getPublicUrl('1.png').data.publicUrl : '') ||
    avatarPdh;

  if (loading) return <ProfileSkeleton />;

  return (
    <div className="min-h-screen bg-bg pb-28 md:pb-14 text-fg relative overflow-x-clip selection:bg-primary/20">
      {/* Subtle warm-lavender editorial wash at top */}
      <div className="absolute top-0 left-0 w-full h-[360px] bg-gradient-to-b from-primary/6 via-secondary-container/25 to-transparent pointer-events-none" />

      {/* Toast Notification */}
      <AnimatePresence>
        {inviteToast && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 50, scale: 0.9 }}
            className={`fixed bottom-24 md:bottom-8 left-1/2 -translate-x-1/2 z-[70] max-w-[calc(100vw-2rem)] px-5 py-3 rounded-full text-white text-xs sm:text-sm font-bold shadow-2xl transition-all text-center whitespace-normal sm:whitespace-nowrap ${toastType === 'success' ? 'bg-success' :
                toastType === 'error' ? 'bg-danger' : 'bg-primary text-primary-fg'
              }`}
          >
            {inviteToast}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10 space-y-8 lg:space-y-10 pt-5 md:pt-7">
        {/* Editorial Page Header */}
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="block text-[10px] font-bold uppercase tracking-[0.18em] text-primary/80 mb-0.5">
              Karakter &amp; Statistik
            </span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-fg">Profil</h1>
          </div>
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="w-10 h-10 rounded-2xl border border-border bg-surface hover:bg-primary/10 hover:border-primary/30 text-fg flex items-center justify-center transition-colors shadow-xs active:scale-95"
            aria-label="Pengaturan"
            title="Pengaturan"
          >
            <Settings size={18} />
          </button>
        </div>

        <motion.div
          variants={containerVariants}
          initial="hidden"
          animate="visible"
          className="space-y-8 lg:space-y-10"
        >
          {/* ============================================================ */}
          {/* 1. PRIMARY HERO COMPOSITION:                                  */}
          {/*    Desktop: Left (Character Showcase + Avatar Collection)    */}
          {/*             Right (Player Identity, Stats & Analytics)       */}
          {/*    Mobile:  Showcase -> Avatar Collection -> Identity -> ... */}
          {/*    Tablet:  Character Studio (Showcase | Collection) -> ...  */}
          {/* ============================================================ */}
          <div className="grid grid-cols-1 lg:grid-cols-[410px_1fr] xl:grid-cols-[450px_1fr] gap-7 lg:gap-9 items-start">

            {/* ── LEFT COLUMN (Desktop) / FIRST (Mobile & Tablet): Character Experience Studio ── */}
            <div className="lg:sticky lg:top-6 min-w-0">
              <motion.section
                variants={itemVariants}
                aria-label="Karakter dan Koleksi Avatar"
                className="rounded-[28px] border border-primary/15 bg-surface shadow-[var(--skd-elevation-2)] overflow-hidden grid grid-cols-1 md:grid-cols-[1.08fr_0.92fr] lg:grid-cols-1"
              >
                {/* A. CHARACTER SHOWCASE — Primary Visual Focal Point */}
                <div
                  className="relative flex flex-col justify-between p-4 sm:p-5 lg:p-6 min-h-[280px] sm:min-h-[320px] md:min-h-[380px] lg:min-h-[385px] xl:min-h-[420px] overflow-hidden"
                  style={{
                    background: 'radial-gradient(circle at 50% 34%, #ffffff 0%, #ede9fe 48%, #ddd6fe 100%)',
                  }}
                >
                  {/* Subtle studio light halo */}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="w-56 h-56 sm:w-64 sm:h-64 lg:w-72 lg:h-72 rounded-full bg-white/50 blur-2xl" />
                  </div>

                  {/* Top minimal studio HUD: active character tag + Ganti Avatar */}
                  <div className="relative z-20 flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/85 border border-white text-primary-subtle-fg shadow-xs min-w-0">
                      <span className="w-2 h-2 rounded-full bg-primary shrink-0" />
                      <span className="text-[11px] font-extrabold tracking-wide uppercase truncate max-w-[140px]">
                        {selectedAvatar?.name || 'Avatar 1'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsEditProfileOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white/95 hover:bg-white text-primary font-bold text-xs rounded-full shadow-sm hover:shadow-md transition-all active:scale-95 shrink-0 whitespace-nowrap"
                    >
                      <SquarePen size={14} />
                      <span>Ganti Avatar</span>
                    </button>
                  </div>

                  {/* Hero Character Stage */}
                  <div className="relative z-10 flex-1 flex flex-col items-center justify-center py-2 sm:py-3 min-h-0">
                    <AnimatePresence mode="wait">
                      <motion.img
                        key={selectedAvatar?.id || 'default-avatar'}
                        src={activeShowcaseUrl}
                        alt={selectedAvatar?.name || 'Avatar'}
                        onError={(e) => {
                          e.currentTarget.onerror = null;
                          e.currentTarget.src = avatarPdh;
                        }}
                        initial={{ opacity: 0, scale: 0.94, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
                        className="w-[68%] sm:w-[62%] md:w-[78%] lg:w-[78%] max-w-[235px] sm:max-w-[270px] lg:max-w-[310px] xl:max-w-[340px] h-auto max-h-[225px] sm:max-h-[265px] md:max-h-[295px] lg:max-h-[325px] object-contain object-center mx-auto select-none relative z-10"
                        style={{ filter: 'drop-shadow(0 16px 26px rgba(79, 70, 229, 0.24))' }}
                      />
                    </AnimatePresence>

                    {/* Grounded RPG Pedestal Shadow */}
                    <div className="relative -mt-2 flex items-center justify-center pointer-events-none">
                      <div className="w-40 sm:w-48 h-5 rounded-full bg-primary/18 blur-md" />
                      <div className="absolute w-32 sm:w-40 h-3 rounded-full border border-white/60 bg-white/25" />
                    </div>
                  </div>
                </div>

                {/* B. AVATAR COLLECTION — Directly docked with Character Showcase */}
                <div className="border-t md:border-t-0 md:border-l lg:border-l-0 lg:border-t border-border bg-surface-subtle/75 p-4 sm:p-5 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="min-w-0">
                      <h3 className="font-extrabold text-sm flex items-center gap-2 text-fg">
                        <Star size={15} className="text-warning shrink-0" />
                        <span>Koleksi Avatar</span>
                      </h3>
                      <p className="text-[11px] text-fg-muted mt-0.5 truncate">
                        Ketuk karakter untuk mengganti tampilan.
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] font-bold font-space px-2.5 py-1 rounded-full bg-surface border border-border text-fg-secondary">
                        {unlockedAvatarCount}/{availableCharacters.length}
                      </span>
                      <div className="hidden lg:flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => scrollAvatarCollection('left')}
                          className="w-7 h-7 rounded-full border border-border bg-surface hover:border-primary/40 hover:text-primary text-fg-muted flex items-center justify-center transition-colors"
                          aria-label="Geser koleksi avatar ke kiri"
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => scrollAvatarCollection('right')}
                          className="w-7 h-7 rounded-full border border-border bg-surface hover:border-primary/40 hover:text-primary text-fg-muted flex items-center justify-center transition-colors"
                          aria-label="Geser koleksi avatar ke kanan"
                        >
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div
                    ref={avatarScrollRef}
                    className="flex gap-2.5 sm:gap-3 overflow-x-auto pb-1.5 custom-scrollbar snap-x snap-mandatory scroll-smooth md:grid md:grid-cols-3 md:gap-2.5 md:overflow-y-auto md:overflow-x-visible md:max-h-[300px] md:pb-0 md:pr-1 lg:flex lg:flex-nowrap lg:overflow-x-auto lg:overflow-y-visible lg:max-h-none lg:pb-1.5 lg:pr-0"
                  >
                    {availableCharacters.map((char) => {
                      const isUnlocked = char.is_free || profile?.unlocked_avatars?.includes(char.id);
                      const isActive = selectedAvatar?.id === char.id;
                      return (
                        <button
                          type="button"
                          key={char.id}
                          onClick={(e) => {
                            if (isUnlocked) {
                              setSelectedAvatar(char);
                              e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                            } else {
                              showToast('Kostum ini terkunci! Beli di Toko.', 'error');
                            }
                          }}
                          aria-pressed={isActive}
                          className={`snap-start flex-shrink-0 w-[88px] sm:w-[96px] md:w-full lg:w-[92px] rounded-2xl overflow-hidden cursor-pointer transition-all duration-200 relative flex flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary
                            ${isActive
                              ? 'border-2 border-primary bg-primary-subtle shadow-[0_6px_16px_rgba(99,102,241,0.18)] ring-2 ring-primary/15'
                              : isUnlocked
                                ? 'border border-border bg-surface hover:border-primary/45 hover:-translate-y-0.5 active:scale-95'
                                : 'border border-border/70 bg-surface/60 opacity-65 grayscale hover:grayscale-0 hover:opacity-90 active:scale-95'
                            }
                          `}
                        >
                          <div className={`aspect-square w-full relative p-2 flex items-center justify-center flex-shrink-0 ${isActive ? 'bg-primary-subtle/70' : 'bg-surface-subtle/80'}`}>
                            <img
                              src={char.image_url || avatarPdh}
                              alt={char.name}
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.src = avatarPdh;
                              }}
                              className="w-full h-full object-contain relative z-10"
                            />
                            {!isUnlocked && (
                              <div className="absolute inset-0 bg-surface/65 flex items-center justify-center z-20">
                                <div className="w-7 h-7 rounded-full bg-surface border border-border flex items-center justify-center shadow-xs">
                                  <Lock className="text-fg-muted" size={14} />
                                </div>
                              </div>
                            )}
                            {isActive && (
                              <div className="absolute top-1.5 right-1.5 z-30 bg-primary text-primary-fg rounded-full p-0.5 shadow-sm">
                                <CheckCircle2 size={12} />
                              </div>
                            )}
                          </div>
                          <div className={`py-2 px-1.5 text-center flex-shrink-0 w-full ${isActive ? 'bg-primary text-primary-fg' : 'bg-surface text-fg border-t border-border/80'}`}>
                            <span className="block font-bold text-[10px] uppercase tracking-wider truncate">
                              {char.name}
                            </span>
                            {isActive && (
                              <span className="mt-1 inline-flex items-center justify-center bg-primary-fg text-primary font-extrabold text-[8px] px-2 py-0.5 rounded-full tracking-wider">
                                AKTIF
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.section>
            </div>

            {/* ── RIGHT COLUMN (Desktop) / BELOW STUDIO (Mobile & Tablet): Player Profile & Analytics ── */}
            <div className="flex flex-col gap-6 lg:gap-7 min-w-0">

              {/* 1. Player Identity, Rank, Level/XP & Social — Editorial Hero on Warm Canvas */}
              <motion.section
                variants={itemVariants}
                aria-label="Identitas dan Progres Pemain"
                className="pb-6 border-b border-border/90 space-y-5"
              >
                {/* Target + Rank + Name */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="min-w-0 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center px-3 py-1 bg-primary-subtle text-primary-subtle-fg rounded-full text-[10px] font-extrabold tracking-wider uppercase">
                        TARGET: {SCHOOLS.find(s => s.id === (profile?.target_kedinasan || 'ipdn'))?.name || 'SEKOLAH KEDINASAN'}
                      </span>
                      {isMasterTwk && (
                        <span className="text-[10px] bg-primary-subtle text-primary-subtle-fg px-2.5 py-1 rounded-full font-bold tracking-wider inline-flex items-center gap-1">
                          <Star size={10} /> MASTER TWK
                        </span>
                      )}
                      {isMasterTiu && (
                        <span className="text-[10px] bg-info-subtle text-info-fg px-2.5 py-1 rounded-full font-bold tracking-wider inline-flex items-center gap-1">
                          <Zap size={10} /> MASTER TIU
                        </span>
                      )}
                      {isMasterTkp && (
                        <span className="text-[10px] bg-tertiary-container text-on-tertiary-container px-2.5 py-1 rounded-full font-bold tracking-wider inline-flex items-center gap-1">
                          <Flame size={10} /> MASTER TKP
                        </span>
                      )}
                    </div>

                    <div>
                      <h2 className="text-2xl sm:text-3xl font-black text-fg uppercase tracking-tight leading-tight truncate">
                        {profile ? (profile.nickname || profile.username) : 'PEJUANG SKD'}
                      </h2>
                      <p className="text-fg-muted font-bold text-xs mt-0.5">
                        @{profile ? profile.username.toLowerCase().replace(/\s/g, '') : 'pejuang_skd'}
                      </p>
                    </div>
                  </div>

                  {/* Rank badge */}
                  <div className="shrink-0 self-start">
                    <RankBadge score={profile?.score || 0} size="md" />
                  </div>
                </div>

                {/* Level & XP Progress */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center text-xs font-bold">
                    <span className="inline-flex items-center gap-1.5 bg-primary-subtle text-primary-subtle-fg px-2.5 py-0.5 rounded-full text-[11px] font-extrabold tracking-wide">
                      LEVEL {profile?.level || 1}
                    </span>
                    <span className="text-fg-secondary font-space text-xs tabular-nums">
                      {currentXPProgress.toLocaleString()} / {levelXPRequired.toLocaleString()} XP
                    </span>
                  </div>
                  <div className="h-2.5 w-full bg-surface border border-border rounded-full overflow-hidden shadow-inner">
                    <div
                      className="h-full bg-gradient-to-r from-primary to-secondary rounded-full transition-[width] duration-1000 ease-out"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>

                {/* Social Counters + Cari Teman */}
                <div className="flex flex-wrap items-center gap-4 sm:gap-6 pt-1">
                  <button
                    type="button"
                    onClick={() => { setFollowModalTab('mengikuti'); setIsFollowModalOpen(true); }}
                    className="flex items-baseline gap-2 group cursor-pointer"
                  >
                    <span className="text-lg sm:text-xl font-black text-fg font-space tabular-nums group-hover:text-primary transition-colors">
                      {followingCount}
                    </span>
                    <span className="text-[11px] text-fg-muted font-bold uppercase tracking-wider group-hover:text-primary transition-colors">
                      Mengikuti
                    </span>
                  </button>
                  <div className="w-px h-5 bg-border" />
                  <button
                    type="button"
                    onClick={() => { setFollowModalTab('pengikut'); setIsFollowModalOpen(true); }}
                    className="flex items-baseline gap-2 group cursor-pointer"
                  >
                    <span className="text-lg sm:text-xl font-black text-fg font-space tabular-nums group-hover:text-primary transition-colors">
                      {followersCount}
                    </span>
                    <span className="text-[11px] text-fg-muted font-bold uppercase tracking-wider group-hover:text-primary transition-colors">
                      Pengikut
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSearchFriendModal(true)}
                    className="ml-auto h-9 px-4 rounded-full bg-primary text-primary-fg flex items-center justify-center gap-2 hover:bg-primary-hover transition-all shrink-0 text-xs font-bold shadow-xs active:scale-95"
                    aria-label="Cari dan tambah teman"
                  >
                    <UserPlus size={14} />
                    <span>Cari Teman</span>
                  </button>
                </div>
              </motion.section>

              {/* 2. Four-Stat Telemetry Strip (Single unified hairline strip, no repetitive boxes) */}
              <motion.section
                variants={itemVariants}
                aria-label="Statistik Pemain"
                className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-border rounded-2xl overflow-hidden border border-border shadow-[var(--skd-elevation-1)]"
              >
                {[
                  { label: 'Hari Streak', value: profile?.streak || 0, icon: <Flame size={17} />, accent: 'bg-tertiary-container text-on-tertiary-container' },
                  { label: 'Energi', value: `${profile?.energy || 0} / 25`, icon: <Zap size={17} />, accent: 'bg-warning-subtle text-warning-fg' },
                  { label: 'Koin', value: (profile?.coins || 0).toLocaleString('id-ID'), icon: <Coins size={17} />, accent: 'bg-coin-subtle text-coin-text' },
                  { label: 'Soal Selesai', value: quizzesDone, icon: <Star size={17} />, accent: 'bg-info-subtle text-info-fg' },
                ].map((stat, i) => (
                  <div key={i} className="flex items-center gap-2.5 p-3.5 sm:p-4 bg-surface min-w-0">
                    <div className={`w-9 h-9 rounded-xl ${stat.accent} flex items-center justify-center shrink-0`}>
                      {stat.icon}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-base font-bold text-fg font-space leading-tight whitespace-nowrap tabular-nums">
                        {stat.value}
                      </div>
                      <div className="text-[10px] font-bold text-fg-muted uppercase tracking-wider truncate">
                        {stat.label}
                      </div>
                    </div>
                  </div>
                ))}
              </motion.section>

              {/* 3. Learning Performance — Tonal Band */}
              <motion.section
                variants={itemVariants}
                aria-label="Performa Belajar"
                className="bg-surface-subtle/90 border border-border rounded-3xl p-5 sm:p-6"
              >
                <div className="flex justify-between items-center mb-5">
                  <h3 className="font-extrabold flex items-center gap-2 text-sm sm:text-base text-fg">
                    <BarChart2 size={17} className="text-primary" /> Performa Belajar
                  </h3>
                  <span className="text-[10px] text-fg-secondary bg-surface border border-border px-2.5 py-1 rounded-full font-bold font-space uppercase tracking-wider">
                    {totalAttempts} attempt
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 sm:gap-4">
                  <ProgressRing
                    value={quizzesDone}
                    max={RING_TARGETS.quizzes}
                    label="Kuis Selesai"
                    sublabel={`/ ${RING_TARGETS.quizzes} target`}
                    accent="stroke-primary"
                  />
                  <ProgressRing
                    value={avgAccuracy}
                    max={RING_TARGETS.accuracy}
                    label="Akurasi"
                    sublabel="persen"
                    accent="stroke-success"
                  />
                  <ProgressRing
                    value={bestSurvival}
                    max={RING_TARGETS.survival}
                    label="Skor Survival"
                    sublabel={`/ ${RING_TARGETS.survival} target`}
                    accent="stroke-warning"
                  />
                </div>
              </motion.section>

              {/* 4. SKD Analytics — Dedicated Analytical Studio Panel */}
              <motion.section
                variants={itemVariants}
                aria-label="Analisis SKD"
                className="bg-surface border border-border rounded-3xl shadow-[var(--skd-elevation-1)] p-5 sm:p-6 flex flex-col gap-5"
              >
                <div className="flex justify-between items-center">
                  <h3 className="font-extrabold flex items-center gap-2 text-sm sm:text-base text-fg">
                    <Target size={17} className="text-primary" /> Analisis SKD
                  </h3>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
                    Ambang BKN
                  </span>
                </div>

                <div className="w-full">
                  <Suspense fallback={<div className="flex items-center justify-center h-40 text-xs text-fg-muted">Memuat Grafik...</div>}>
                    <ProfileCharts
                      radarData={radarData}
                      radarOptions={{
                        ...radarOptions,
                        scales: {
                          r: {
                            angleLines: { color: 'rgba(0,0,0,0.06)' },
                            grid: { color: 'rgba(0,0,0,0.06)' },
                            pointLabels: { color: '#475569', font: { size: 11, weight: 'bold' as const } },
                            ticks: { display: false, min: 0, max: 100 }
                          }
                        },
                      }}
                      lineData={lineData}
                      lineOptions={lineOptions}
                    />
                  </Suspense>
                </div>

                {limitedTrend && (
                  <p className="text-[11px] text-fg-muted -mt-2">
                    Riwayat masih terbatas ({trendValues.length} observasi). Tren akan tergambar setelah ada latihan di hari lain.
                  </p>
                )}

                {/* Sub-test score estimates & AI recommendation */}
                <div className="grid grid-cols-1 md:grid-cols-[0.9fr_1.1fr] gap-4 items-stretch">
                  <div className="flex justify-between items-center px-4 py-3.5 bg-surface-subtle rounded-2xl border border-border">
                    {[
                      { cat: 'TWK', score: twkScore, min: 65 },
                      { cat: 'TIU', score: tiuScore, min: 80 },
                      { cat: 'TKP', score: tkpScore, min: 166 },
                    ].map((s, i) => (
                      <React.Fragment key={s.cat}>
                        {i > 0 && <div className="w-px h-10 bg-border" />}
                        <div className="text-center flex-1">
                          <div className="text-[10px] font-bold text-fg-muted mb-0.5 uppercase tracking-wider">{s.cat}</div>
                          <div className={`font-space font-bold text-lg tabular-nums ${s.score >= s.min ? 'text-success' : 'text-danger'}`}>{s.score}</div>
                          <div className="text-[10px] text-fg-muted/80 font-space">min {s.min}</div>
                        </div>
                      </React.Fragment>
                    ))}
                  </div>

                  <div className="bg-primary-subtle/75 border border-primary/20 rounded-2xl p-4 flex flex-col justify-center">
                    <h4 className="text-[10px] font-extrabold tracking-wider text-primary uppercase mb-1 flex items-center gap-1.5">
                      <Bot size={13} /> Rekomendasi AI
                    </h4>
                    <p className="text-xs text-fg-secondary font-medium leading-relaxed">
                      {rekomendasiAI}
                    </p>
                  </div>
                </div>
              </motion.section>
            </div>
          </div>

          {/* ============================================================ */}
          {/* 2. LOWER SECTIONS: Pencapaian (Open Editorial) + Rival       */}
          {/* ============================================================ */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-start pt-2">
            {/* Pencapaian — Open on Warm Ivory Canvas */}
            <motion.section variants={itemVariants} className="lg:col-span-7 flex flex-col">
              <div className="flex flex-wrap items-end justify-between gap-2 mb-4">
                <div>
                  <h3 className="font-black text-lg flex items-center gap-2.5 text-fg">
                    <Trophy size={20} className="text-warning" /> Pencapaian
                  </h3>
                  <p className="text-xs sm:text-sm text-fg-muted mt-0.5">
                    Kumpulkan pencapaian untuk menunjukkan progresmu.
                  </p>
                </div>
                <span className="text-[11px] font-bold font-space px-3 py-1 rounded-full bg-warning-subtle text-warning-fg border border-warning/25">
                  {unlockedBadgesCount}/{dynamicBadges.length} Terbuka
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {dynamicBadges.map(badge => (
                  <div
                    key={badge.id}
                    className={`flex items-center gap-3.5 p-4 rounded-2xl border transition-all ${
                      badge.unlocked
                        ? 'border-warning/35 bg-gradient-to-br from-amber-50/90 to-surface shadow-xs'
                        : 'border-dashed border-border bg-surface/50 opacity-60 grayscale'
                    }`}
                  >
                    <div
                      className={`w-12 h-12 flex-shrink-0 rounded-2xl flex items-center justify-center border ${
                        badge.unlocked
                          ? 'border-white bg-gradient-to-br from-warning-subtle to-warning text-warning-fg shadow-sm'
                          : 'border-border bg-surface-container text-fg-muted'
                      }`}
                    >
                      {getBadgeIcon(badge.icon as string)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className="font-bold text-sm text-fg truncate mb-0.5">{badge.name}</h4>
                      <p className="text-xs text-fg-muted font-medium line-clamp-2 leading-relaxed">{badge.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </motion.section>

            {/* Rival */}
            <motion.section
              variants={itemVariants}
              className="lg:col-span-5 bg-surface border border-border rounded-3xl shadow-[var(--skd-elevation-1)] p-5 sm:p-6 flex flex-col"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-black text-lg flex items-center gap-2.5 text-fg">
                  <Swords size={20} className="text-danger" /> Rival
                </h3>
                <button
                  type="button"
                  onClick={() => setSearchFriendModal(true)}
                  className="text-[11px] text-primary font-bold hover:text-primary-hover tracking-wider uppercase"
                >
                  Cari &gt;
                </button>
              </div>

              {/* Search Rival */}
              <div className="relative mb-4">
                <UserPlus size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-muted" />
                <input
                  type="text"
                  value={newFriendName}
                  onChange={(e) => setNewFriendName(e.target.value)}
                  placeholder="Cari rival..."
                  className="w-full bg-surface-subtle border border-border rounded-2xl pl-9 pr-3 py-2.5 text-sm outline-none focus:border-primary transition-colors text-fg placeholder:text-fg-muted"
                />
              </div>

              {/* Rival List */}
              <div className="flex-1 overflow-y-auto space-y-2.5 custom-scrollbar pr-1 max-h-[380px]">
                {filteredFriends.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <div className="w-14 h-14 rounded-full bg-surface-subtle flex items-center justify-center mb-3">
                      <Swords size={24} className="text-fg-muted/50" />
                    </div>
                    <p className="text-fg-muted text-xs font-bold">Belum ada rival terdaftar atau ditemukan.</p>
                  </div>
                ) : (
                  filteredFriends.map((friend) => (
                    <div key={friend.id} className="relative flex items-center justify-between p-3 rounded-2xl bg-surface-subtle border border-border hover:border-primary/30 transition-colors group gap-2 overflow-hidden">
                      <div className="flex items-center gap-3 cursor-pointer min-w-0 flex-1" onClick={() => setSelectedPlayerId(String(friend.id))}>
                        <div className="relative flex-shrink-0">
                          <img src={friend.avatar} alt={friend.name} className="w-10 h-10 rounded-full bg-surface object-cover border border-border" />
                          <div className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-surface ${friend.online ? 'bg-success' : 'bg-fg-muted/50'}`} />
                        </div>
                        <div className="min-w-0">
                          <h4 className="font-bold text-xs truncate text-fg group-hover:text-primary transition-colors">{friend.name}</h4>
                          <p className="text-[10px] font-space text-fg-muted truncate">{friend.username} · Lv.{friend.level} · {friend.streak} streak</p>
                        </div>
                      </div>
                      <div className="flex-shrink-0 flex items-center gap-1">
                        <button
                          disabled={inviteStatus === 'inviting'}
                          onClick={(e) => { e.stopPropagation(); sendInvite(String(friend.id), friend.name); }}
                          className={`px-3 py-1.5 font-bold rounded-xl text-[10px] transition-colors whitespace-nowrap ${inviteStatus === 'inviting' && targetId === String(friend.id)
                              ? 'bg-warning text-warning-fg animate-pulse'
                              : 'bg-primary hover:bg-primary-hover text-primary-fg disabled:opacity-50 disabled:cursor-not-allowed'
                            }`}
                        >
                          {inviteStatus === 'inviting' && targetId === String(friend.id) ? 'Tunggu' : 'Tantang'}
                        </button>
                        {inviteStatus === 'inviting' && targetId === String(friend.id) && (
                          <button
                            onClick={(e) => { e.stopPropagation(); cancelInvite(); }}
                            className="px-2.5 py-1.5 font-bold rounded-xl text-[10px] bg-danger hover:bg-danger/90 text-white transition-colors whitespace-nowrap"
                          >
                            Batal
                          </button>
                        )}
                        <button
                          onClick={(e) => { e.stopPropagation(); handleRemoveFriend(friend.id); }}
                          className="p-1.5 bg-danger/10 hover:bg-danger/20 text-danger rounded-xl transition-colors flex-shrink-0"
                          title="Hapus rival"
                          aria-label="Hapus rival"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.section>
          </div>
        </motion.div>
      </div>

      {/* Edit Profile Modal */}
      <AnimatePresence>
        {isEditProfileOpen && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-overlay backdrop-blur-md z-[100] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.9, y: 20 }}
              className="bg-surface border border-border rounded-[var(--m3-shape-large)] w-full max-w-lg overflow-hidden shadow-2xl max-h-[90dvh] flex flex-col"
            >
              <div className="flex justify-between items-center p-4 border-b border-border">
                <h3 className="font-bold text-lg">Edit Profil &amp; Karakter</h3>
                <button onClick={() => setIsEditProfileOpen(false)} className="w-8 h-8 rounded-full flex items-center justify-center text-fg-muted hover:text-fg hover:bg-surface-subtle transition-colors" aria-label="Tutup modal">
                  <X size={20} />
                </button>
              </div>

              <div className="p-5 sm:p-6 overflow-y-auto custom-scrollbar flex-1 space-y-6">
                {/* Username Input */}
                <div>
                  <h4 className="text-sm font-bold text-fg-muted mb-3">NAMA PEJUANG CPNS</h4>
                  <input
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    placeholder="Masukkan nama..."
                    maxLength={15}
                    className="w-full bg-surface border border-border rounded-[var(--m3-shape-medium)] p-3 text-sm font-bold outline-none focus:border-primary transition-colors text-fg"
                  />
                </div>
                {/* Target Kedinasan */}
                <div>
                  <h4 className="text-sm font-bold text-fg-muted mb-3">TARGET KEDINASAN</h4>
                  <div className="relative">
                    <select
                      value={targetKedinasan}
                      onChange={(e) => setTargetKedinasan(e.target.value)}
                      className="w-full bg-surface border border-border rounded-[var(--m3-shape-medium)] p-3 text-sm font-bold appearance-none outline-none focus:border-primary transition-colors"
                    >
                      {SCHOOLS.map(opt => (
                        <option key={opt.id} value={opt.id}>{opt.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {/* Avatar Selection */}
                <div>
                  <h4 className="text-sm font-bold text-fg-muted mb-3">PILIH AVATAR</h4>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 sm:gap-3">
                    {availableCharacters.map(opt => {
                      const isUnlocked = opt.is_free || profile?.unlocked_avatars?.includes(opt.id);
                      return (
                        <div
                          key={opt.id}
                          onClick={() => {
                            if (isUnlocked) {
                              setSelectedAvatar(opt);
                            } else {
                              showToast(`Avatar "${opt.name}" terkunci! Beli di Toko.`, 'error');
                            }
                          }}
                          className={`cursor-pointer rounded-[var(--m3-shape-medium)] border-2 transition-all p-1.5 flex flex-col items-center gap-1 relative ${selectedAvatar?.id === opt.id
                              ? 'border-primary bg-primary-subtle shadow-sm'
                              : isUnlocked ? 'border-border hover:border-primary bg-surface-subtle' : 'border-border opacity-50'
                            }`}
                        >
                          <div className="relative w-full aspect-square rounded-[var(--m3-shape-medium)] overflow-hidden bg-surface border border-border">
                            <img
                              src={opt.image_url || avatarPdh}
                              alt={opt.name}
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.src = avatarPdh;
                              }}
                              className="w-full h-full object-contain p-1"
                            />
                            {!isUnlocked && (
                              <div className="absolute inset-0 bg-overlay backdrop-blur-sm flex items-center justify-center">
                                <Lock size={16} className="text-fg" />
                              </div>
                            )}
                          </div>
                          <span className="text-[9px] font-bold text-center leading-tight">{opt.name}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                {/* Badge pinning */}
                <div>
                  <h4 className="text-sm font-bold text-fg-muted mb-3">PIN LENCANA (MAKS. 3)</h4>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
                    {dynamicBadges.filter(b => b.unlocked).map(badge => {
                      const isPinned = pinnedBadges.includes(badge.id);
                      return (
                        <div
                          key={badge.id}
                          onClick={() => togglePinBadge(badge.id)}
                          className={`cursor-pointer w-full aspect-square rounded-[var(--m3-shape-medium)] border-2 flex items-center justify-center text-2xl transition-all relative
                            ${isPinned ? 'border-primary bg-primary-subtle' : 'border-border hover:border-primary'}
                          `}
                        >
                          {getBadgeIcon(badge.icon as string)}
                          {isPinned && <CheckCircle2 size={14} className="absolute -top-2 -right-2 text-primary bg-surface shadow-sm rounded-full" />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="p-4 border-t border-border">
                <button
                  onClick={handleSaveProfile}
                  className="w-full bg-primary text-primary-fg font-bold py-3 rounded-[var(--m3-shape-medium)] hover:bg-primary-hover transition-colors shadow-sm"
                >
                  Simpan Perubahan
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Search Friend Modal */}
      <AnimatePresence>
        {searchFriendModal && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-overlay backdrop-blur-md z-[100] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              className="bg-surface border border-border rounded-[var(--m3-shape-large)] w-full max-w-sm overflow-hidden shadow-2xl flex flex-col max-h-[85vh] sm:max-h-[90vh] mx-1"
            >
              <div className="flex justify-between items-center p-4 border-b border-border">
                <h3 className="font-bold text-lg">Cari Teman</h3>
                <button onClick={() => setSearchFriendModal(false)} className="text-fg-muted hover:text-fg transition-colors">
                  <X size={20} />
                </button>
              </div>

              <div className="p-5">
                <form onSubmit={handleSearchProfile} className="flex gap-2 mb-4">
                  <input
                    type="text"
                    value={newFriendName}
                    onChange={(e) => setNewFriendName(e.target.value)}
                    placeholder="Masukkan username..."
                    className="flex-1 bg-surface-subtle border border-border rounded-[var(--m3-shape-medium)] px-3 py-2 text-sm outline-none focus:border-primary/50 text-fg"
                    disabled={isSearchingFriend}
                  />
                  <button
                    type="submit"
                    disabled={isSearchingFriend || !newFriendName.trim()}
                    className="bg-primary text-primary-fg px-4 rounded-[var(--m3-shape-medium)] font-bold hover:bg-primary-hover disabled:opacity-50 transition-colors"
                  >
                    Cari
                  </button>
                </form>

                {isSearchingFriend ? (
                  <div className="flex flex-col items-center justify-center py-8 text-fg-muted">
                    <div className="animate-spin w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full mb-3" />
                    <p className="text-sm">Mencari pemain...</p>
                  </div>
                ) : searchFriendError ? (
                  <div className="bg-danger/10 border border-danger/20 rounded-[var(--m3-shape-medium)] p-6 flex flex-col items-center text-center text-danger mt-2">
                    <UserPlus size={32} className="mb-2 opacity-50" />
                    <p className="text-sm font-bold">Pemain tidak ditemukan</p>
                    <p className="text-xs mt-1 opacity-70">Pastikan username yang dimasukkan benar.</p>
                  </div>
                ) : searchFriendResult && (
                  <div
                    onClick={() => {
                      setSelectedPlayerId(searchFriendResult.id);
                      setSearchFriendModal(false);
                    }}
                    className="bg-surface-subtle border border-border rounded-[var(--m3-shape-medium)] p-4 flex items-center justify-between cursor-pointer hover:bg-surface transition-colors group"
                  >
                    <div className="flex items-center gap-4">
                      <img
                        src={searchFriendResult.selected_avatar ? resolvePlayerAvatar(searchFriendResult.selected_avatar, availableCharacters, searchFriendResult.username) : dicebearUrl(searchFriendResult.username)}
                        alt={searchFriendResult.username}
                        className="w-14 h-14 rounded-full bg-surface object-cover border border-border"
                      />
                      <div>
                        <h4 className="font-bold text-fg group-hover:text-primary transition-colors">@{searchFriendResult.username}</h4>
                        <div className="text-xs font-bold text-premium">
                          Skor: {searchFriendResult.score}
                        </div>
                      </div>
                    </div>
                    <div className="bg-surface p-2 rounded-full group-hover:bg-primary group-hover:text-primary-fg transition-all border border-border">
                      <UserPlus size={16} />
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Follow Details Modal */}
      <AnimatePresence>
        {isFollowModalOpen && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-overlay backdrop-blur-md z-[100] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }}
              className="bg-surface border border-border rounded-[var(--m3-shape-large)] w-full max-w-sm overflow-hidden shadow-2xl flex flex-col max-h-[80vh]"
            >
              <div className="flex justify-between items-center p-4 border-b border-border">
                <h3 className="font-bold text-lg">{followModalTab === 'mengikuti' ? 'Mengikuti' : 'Pengikut'}</h3>
                <button onClick={() => setIsFollowModalOpen(false)} className="text-fg-muted hover:text-fg transition-colors">
                  <X size={20} />
                </button>
              </div>

              <div className="flex border-b border-border">
                <button
                  className={`flex-1 py-3 text-sm font-bold transition-colors ${followModalTab === 'mengikuti' ? 'text-primary border-b-2 border-primary' : 'text-fg-muted hover:text-fg'}`}
                  onClick={() => setFollowModalTab('mengikuti')}
                >
                  Mengikuti
                </button>
                <button
                  className={`flex-1 py-3 text-sm font-bold transition-colors ${followModalTab === 'pengikut' ? 'text-primary border-b-2 border-primary' : 'text-fg-muted hover:text-fg'}`}
                  onClick={() => setFollowModalTab('pengikut')}
                >
                  Pengikut
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 custom-scrollbar min-h-[250px]">
                {isFollowListLoading ? (
                  <div className="flex justify-center items-center h-40">
                    <div className="animate-spin w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full" />
                  </div>
                ) : (
                  <>
                    {followModalTab === 'mengikuti' && (
                      followingList.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-40 text-center text-fg-muted">
                          <UserPlus size={32} className="mb-2 opacity-50" />
                          <p className="text-sm">Tidak ada yang diikuti.</p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {followingList.map(item => {
                            const p = item.profiles;
                            if (!p) return null;
                            return (
                              <div key={item.id} onClick={() => setSelectedPlayerId(p.id)} className="flex items-center gap-3 bg-surface-subtle p-3 rounded-[var(--m3-shape-medium)] border border-border cursor-pointer hover:bg-surface transition-colors group">
                                <img
                                  src={p.selected_avatar ? resolvePlayerAvatar(p.selected_avatar, availableCharacters, p.username) : dicebearUrl(p.username)}
                                  alt={p.username}
                                  className="w-10 h-10 rounded-full bg-surface object-cover"
                                />
                                <div className="min-w-0 flex-1">
                                  <h4 className="font-bold text-sm text-fg group-hover:text-primary transition-colors">@{p.username}</h4>
                                  <p className="text-[10px] text-premium font-bold">Skor: {p.score}</p>
                                  <button type="button" onClick={(e) => { e.stopPropagation(); void handleFollowBack(p.id); }} className="mt-1 text-[10px] font-bold text-primary border border-primary/20 bg-primary/10 hover:bg-primary hover:text-primary-fg rounded-[var(--m3-shape-medium)] px-2 py-1">Ikuti balik</button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )
                    )}

                    {followModalTab === 'pengikut' && (
                      followersList.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-40 text-center text-fg-muted">
                          <UserPlus size={32} className="mb-2 opacity-50" />
                          <p className="text-sm">Tidak ada pengikut.</p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {followersList.map(item => {
                            const p = item.profiles;
                            if (!p) return null;
                            return (
                              <div key={item.id} onClick={() => setSelectedPlayerId(p.id)} className="flex items-center gap-3 bg-surface-subtle p-3 rounded-[var(--m3-shape-medium)] border border-border cursor-pointer hover:bg-surface transition-colors group">
                                <img
                                  src={p.selected_avatar ? resolvePlayerAvatar(p.selected_avatar, availableCharacters, p.username) : dicebearUrl(p.username)}
                                  alt={p.username}
                                  className="w-10 h-10 rounded-full bg-surface object-cover"
                                />
                                <div className="min-w-0 flex-1">
                                  <h4 className="font-bold text-sm text-fg group-hover:text-primary transition-colors">@{p.username}</h4>
                                  <p className="text-[10px] text-premium font-bold">Skor: {p.score}</p>
                                  <button type="button" onClick={(e) => { e.stopPropagation(); void handleFollowBack(p.id); }} className="mt-1 text-[10px] font-bold text-primary border border-primary/20 bg-primary/10 hover:bg-primary hover:text-primary-fg rounded-[var(--m3-shape-medium)] px-2 py-1">Ikuti balik</button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )
                    )}
                  </>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Universal Player Profile Modal */}
      {selectedPlayerId && (
        <PlayerProfileModal
          playerId={selectedPlayerId}
          onClose={() => setSelectedPlayerId(null)}
          existingRivalIds={friends.map(f => String(f.id))}
          onSocialChange={() => { void refreshSocial(); }}
        />
      )}
    </div>
  );
}
