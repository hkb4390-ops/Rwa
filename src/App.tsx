import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  Heart,
  Home,
  Layers,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Send,
  X,
  Youtube,
} from 'lucide-react';
import {
  BRAND_BANNER_URL,
  BRAND_LOGO_URL,
  BRAND_NAME,
  BatchItem,
  LoginResponse,
  PdfAttachment,
  PortalRequestError,
  StudentProfile,
  TELEGRAM_CHANNEL_URL,
  TELEGRAM_HANDLE,
  YOUTUBE_CHANNEL_URL,
  YOUTUBE_HANDLE,
  fetchBatches,
  fetchSessionStatus,
  getBookmarkedBatchIds,
  logoutSession,
  onUnauthorized,
  setSessionAuthenticated,
  toggleBookmarkedBatchId,
  verifyStudentLogin,
} from './services/portalApi';
import { installAntiCloneShield } from './security/antiCloneGuard';
import { SplashScreen } from './components/SplashScreen';
import { LoginView } from './components/LoginView';
import { WelcomePopupModal } from './components/WelcomePopupModal';
import { BatchCard, BatchesCatalogView } from './components/BatchesCatalogView';
import { BatchWorkspace } from './components/BatchWorkspace';
import { ActiveVideoRequest, VideoPlayerModal } from './components/VideoPlayerModal';
import { PdfViewerModal } from './components/PdfViewerModal';
import { WatermarkOverlay } from './components/WatermarkOverlay';

type NavTab = 'home' | 'batches' | 'saved';

export default function App() {
  const [sessionChecked, setSessionChecked] = useState(false);
  const [serviceReady, setServiceReady] = useState(false);
  const [showPostLoginSplash, setShowPostLoginSplash] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [showWelcomePopup, setShowWelcomePopup] = useState(false);
  const [welcomeTriggered, setWelcomeTriggered] = useState(false);

  const [navTab, setNavTab] = useState<NavTab>('home');
  const [selectedBatch, setSelectedBatch] = useState<BatchItem | null>(null);

  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [batchesError, setBatchesError] = useState<string | null>(null);
  const [batchesNeedsLink, setBatchesNeedsLink] = useState(false);

  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() =>
    getBookmarkedBatchIds()
  );

  const [hasActiveAccount, setHasActiveAccount] = useState(false);
  const [student, setStudent] = useState<StudentProfile>({
    id: 'guest',
    verified: true,
    name: 'Student',
  });

  const [sheetOpen, setSheetOpen] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const [activeVideo, setActiveVideo] = useState<ActiveVideoRequest | null>(null);
  const [activePdf, setActivePdf] = useState<PdfAttachment | null>(null);

  const isAuthenticated = hasActiveAccount || serviceReady;

  useEffect(() => {
    return installAntiCloneShield();
  }, []);

  const loadBatches = useCallback(async () => {
    setBatchesLoading(true);
    setBatchesError(null);
    setBatchesNeedsLink(false);
    try {
      const list = await fetchBatches();
      setBatches(list);
    } catch (err: unknown) {
      setBatchesNeedsLink(
        err instanceof PortalRequestError && Boolean(err.needsAccountLink)
      );
      setBatchesError(
        err instanceof Error
          ? err.message
          : 'Unable to load batches right now. Please try again.'
      );
    } finally {
      setBatchesLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      const status = await fetchSessionStatus();
      if (!active) return;
      const srvReady = Boolean(status.serviceReady);
      setServiceReady(srvReady);
      if (status.loggedIn) {
        setHasActiveAccount(true);
        setStudent(status.student);
      } else {
        setHasActiveAccount(false);
        setStudent(status.student || { id: 'guest', verified: true, name: 'Student' });
      }
      setSessionChecked(true);
      if (status.loggedIn || srvReady) {
        loadBatches();
      }
    };
    init();
    return () => {
      active = false;
    };
  }, [loadBatches]);

  useEffect(() => {
    const unsubscribe = onUnauthorized(() => {
      setSessionAuthenticated(false);
      setHasActiveAccount(false);
      setStudent({ id: 'guest', verified: true, name: 'Student' });
      setSelectedBatch(null);
      setActiveVideo(null);
      setActivePdf(null);
      setSheetOpen(false);
      setShowPostLoginSplash(false);
      setSessionNotice('Your session has expired. Please sign in again.');
    });
    return unsubscribe;
  }, []);

  // Trigger welcome popup once inside the HRRY RWA portal (after any post-login splash)
  useEffect(() => {
    if (sessionChecked && isAuthenticated && !showPostLoginSplash && !welcomeTriggered) {
      setWelcomeTriggered(true);
      setShowWelcomePopup(true);
    }
  }, [sessionChecked, isAuthenticated, showPostLoginSplash, welcomeTriggered]);

  useEffect(() => {
    const canonicalUrl = window.location.origin + window.location.pathname;
    let canonicalLink = document.querySelector(
      'link[rel="canonical"]'
    ) as HTMLLinkElement | null;
    if (!canonicalLink) {
      canonicalLink = document.createElement('link');
      canonicalLink.rel = 'canonical';
      document.head.appendChild(canonicalLink);
    }
    canonicalLink.href = canonicalUrl;
  }, []);

  const handleSplashDone = useCallback(() => {
    setShowPostLoginSplash(false);
  }, []);

  const handleLoginSuccess = (response: LoginResponse) => {
    setSessionNotice(null);
    setSessionAuthenticated(true);
    setHasActiveAccount(true);
    setStudent(response.student);
    setSelectedBatch(null);
    setNavTab('home');
    setShowPostLoginSplash(true);
    setWelcomeTriggered(false);
    loadBatches();
  };

  const handleToggleBookmark = (batchId: string) => {
    setBookmarkedIds(toggleBookmarkedBatchId(batchId));
  };

  const openNavTab = (tab: NavTab) => {
    setSelectedBatch(null);
    setNavTab(tab);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleSelectBatch = (batch: BatchItem) => {
    setSelectedBatch(batch);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleConnectAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneInput.trim() || !passwordInput) {
      setLinkError('Please enter both mobile number and password.');
      return;
    }
    setLinking(true);
    setLinkError(null);
    try {
      const res = await verifyStudentLogin(phoneInput, passwordInput);
      setSessionAuthenticated(true);
      setHasActiveAccount(true);
      setStudent(res.student);
      setPhoneInput('');
      setPasswordInput('');
      setSheetOpen(false);
      loadBatches();
    } catch (err: unknown) {
      setLinkError(
        err instanceof Error
          ? err.message
          : 'Unable to connect account. Please check your credentials.'
      );
    } finally {
      setLinking(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutSession();
    } finally {
      setSigningOut(false);
      setSessionAuthenticated(false);
      setHasActiveAccount(false);
      setStudent({ id: 'guest', verified: true, name: 'Student' });
      setSelectedBatch(null);
      setActiveVideo(null);
      setActivePdf(null);
      setSheetOpen(false);
      setShowPostLoginSplash(false);
      setSessionNotice(null);
      if (serviceReady) {
        loadBatches();
      }
    }
  };

  const savedSet = useMemo(() => new Set(bookmarkedIds), [bookmarkedIds]);
  const displayName = student?.name?.trim() || 'Student';

  return (
    <>
      {!sessionChecked ? (
        <div className="portal-canvas flex min-h-dvh items-center justify-center">
          <div className="h-9 w-9 animate-spin rounded-full border-3 border-indigo-500/20 border-t-indigo-500" />
        </div>
      ) : !isAuthenticated ? (
        <LoginView
          sessionExpiredNotice={sessionNotice}
          onLoginSuccess={handleLoginSuccess}
        />
      ) : (
        <>
          {showPostLoginSplash && <SplashScreen onDone={handleSplashDone} />}

          <div className="hd-app">
            {/* Main Header Bar (hidden inside batch workspace, which renders its own back bar) */}
            {!selectedBatch && (
              <header className="hd-bar">
                <button
                  type="button"
                  onClick={() => openNavTab('home')}
                  className="hd-bar-brand"
                >
                  <img
                    src={BRAND_LOGO_URL}
                    alt={BRAND_NAME}
                    referrerPolicy="no-referrer"
                  />
                  <span>{BRAND_NAME}</span>
                </button>

                <div className="hd-bar-right">
                  <a
                    href={TELEGRAM_CHANNEL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Join Telegram Channel"
                    className="hd-ibtn"
                  >
                    <Send className="h-4.5 w-4.5" />
                  </a>

                  <button
                    type="button"
                    onClick={() => {
                      setLinkError(null);
                      setSheetOpen(true);
                    }}
                    aria-label="Profile & Account"
                    className="hd-avatar"
                  >
                    <img
                      src={BRAND_LOGO_URL}
                      alt="Profile"
                      referrerPolicy="no-referrer"
                    />
                    <span className="hd-dot" aria-hidden="true" />
                  </button>
                </div>
              </header>
            )}

            {/* Active View Content */}
            <main>
              {selectedBatch ? (
                <BatchWorkspace
                  batch={selectedBatch}
                  onBack={() => setSelectedBatch(null)}
                  onPlayVideo={setActiveVideo}
                  onOpenPdf={setActivePdf}
                  onOpenAccountSheet={() => setSheetOpen(true)}
                />
              ) : navTab === 'home' ? (
                <div className="hd-page">
                  <h1 className="hd-hello">
                    Hello, <b>{displayName}</b>
                  </h1>

                  {/* 3:1 Hero Banner */}
                  <div className="hd-banner">
                    <img
                      src={BRAND_BANNER_URL}
                      alt={`${BRAND_NAME} Banner`}
                      referrerPolicy="no-referrer"
                    />
                  </div>

                  {/* 3 Quick Action Tiles */}
                  <div className="hd-tiles">
                    <button
                      type="button"
                      onClick={() => openNavTab('batches')}
                      className="hd-tile"
                    >
                      <div className="hd-tile-ic bg-[#ecebff] text-[#3338c9]">
                        <BookOpen className="h-6 w-6" />
                      </div>
                      <span className="hd-tile-lb">All Batches</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openNavTab('saved')}
                      className="hd-tile"
                    >
                      <div className="hd-tile-ic bg-[#f3e8ff] text-[#8446d6]">
                        <Heart className="h-6 w-6" />
                      </div>
                      <span className="hd-tile-lb">My Batches</span>
                    </button>

                    <a
                      href={TELEGRAM_CHANNEL_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hd-tile"
                    >
                      <div className="hd-tile-ic bg-[#e0f2fe] text-[#0284c7]">
                        <Send className="h-6 w-6" />
                      </div>
                      <span className="hd-tile-lb">Telegram</span>
                    </a>
                  </div>

                  {/* All Batches Section (Full List, No Cutoff) */}
                  <div className="hd-sec">
                    <h3>
                      All Batches{batches.length > 0 ? ` (${batches.length})` : ''}
                    </h3>
                    <button type="button" onClick={() => openNavTab('batches')}>
                      Search Batches
                    </button>
                  </div>

                  {batchesLoading && (
                    <div className="hd-cards">
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <div key={idx} className="hd-card">
                          <div className="hd-skel aspect-video w-full" />
                          <div className="mt-3 space-y-2.5 px-1 pb-1">
                            <div className="hd-skel h-4 w-4/5" />
                            <div className="hd-skel h-10 w-full" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {!batchesLoading && batchesError && (
                    <div className="hd-empty">
                      {batchesNeedsLink ? (
                        <Link2 className="h-9 w-9 text-[#3338c9]" />
                      ) : (
                        <AlertCircle className="h-9 w-9 text-rose-500" />
                      )}
                      <p className="max-w-md text-xs leading-relaxed text-[#6e6e7c] sm:text-sm">
                        {batchesError}
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2.5">
                        {batchesNeedsLink && (
                          <button
                            type="button"
                            onClick={() => setSheetOpen(true)}
                            className="hd-btn"
                          >
                            <Link2 className="h-4 w-4" />
                            <span>Sign In with RWA</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={loadBatches}
                          className={batchesNeedsLink ? 'hd-view hd-ghost min-h-[44px]' : 'hd-btn'}
                        >
                          <RefreshCw className="h-4 w-4" />
                          <span>Retry</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {!batchesLoading && !batchesError && batches.length > 0 && (
                    <div className="hd-cards">
                      {batches.map((batch) => (
                        <BatchCard
                          key={batch.id}
                          batch={batch}
                          isSaved={savedSet.has(batch.id)}
                          onToggleBookmark={handleToggleBookmark}
                          onSelectBatch={handleSelectBatch}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <BatchesCatalogView
                  batches={batches}
                  loading={batchesLoading}
                  error={batchesError}
                  needsAccountLink={batchesNeedsLink}
                  activeTab={navTab === 'saved' ? 'saved' : 'all'}
                  onTabChange={(tab) => setNavTab(tab === 'saved' ? 'saved' : 'batches')}
                  bookmarkedIds={bookmarkedIds}
                  onToggleBookmark={handleToggleBookmark}
                  onSelectBatch={handleSelectBatch}
                  onRetry={loadBatches}
                  onOpenAccountSheet={() => setSheetOpen(true)}
                />
              )}
            </main>

            {/* Brand Footer */}
            <footer className="hd-foot">
              <img src={BRAND_LOGO_URL} alt={BRAND_NAME} referrerPolicy="no-referrer" />
              <div>
                <b>{BRAND_NAME}</b>
                <span>
                  <a
                    href={TELEGRAM_CHANNEL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#3338c9] hover:underline"
                  >
                    Telegram {TELEGRAM_HANDLE}
                  </a>{' '}
                  ·{' '}
                  <a
                    href={YOUTUBE_CHANNEL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#dc2626] hover:underline"
                  >
                    YouTube {YOUTUBE_HANDLE}
                  </a>
                </span>
              </div>
            </footer>

            {/* Floating 3-Item Pill Bottom Navigation */}
            <nav className="hd-nav" aria-label="Bottom Navigation">
              <button
                type="button"
                onClick={() => openNavTab('home')}
                className={!selectedBatch && navTab === 'home' ? 'on' : ''}
              >
                <Home className="h-5 w-5" />
                <span>Home</span>
              </button>

              <button
                type="button"
                onClick={() => openNavTab('batches')}
                className={selectedBatch || navTab === 'batches' ? 'on' : ''}
              >
                <Layers className="h-5 w-5" />
                <span>Batches</span>
              </button>

              <button
                type="button"
                onClick={() => openNavTab('saved')}
                className={!selectedBatch && navTab === 'saved' ? 'on' : ''}
              >
                <Heart className="h-5 w-5" />
                <span>Saved</span>
              </button>
            </nav>
          </div>
        </>
      )}

      {/* Profile & Community Bottom Sheet */}
      {sheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${BRAND_NAME} Profile & Channels`}
          onClick={() => setSheetOpen(false)}
          className="hd-overlay"
        >
          <div onClick={(e) => e.stopPropagation()} className="hd-sheet">
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              aria-label="Close modal"
              className="hd-x"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="hd-sheet-head">
              <img
                src={BRAND_LOGO_URL}
                alt={BRAND_NAME}
                referrerPolicy="no-referrer"
              />
              <h3>{BRAND_NAME}</h3>
              <p>
                Manage your student account and stay updated on our Telegram and YouTube channels.
              </p>
            </div>

            {hasActiveAccount ? (
              <div className="hd-sheet-body">
                <div className="hd-ok">
                  <div className="flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-[#16a34a]" />
                    <b>Signed In: {student?.name || 'RWA Student'}</b>
                  </div>
                  {student?.phone && <code>+91 {student.phone}</code>}
                </div>

                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="hd-btn hd-danger mt-2"
                >
                  <LogOut className="h-4 w-4" />
                  <span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleConnectAccount} className="hd-sheet-body">
                <label htmlFor="hrry-phone">Mobile Number</label>
                <input
                  id="hrry-phone"
                  type="tel"
                  inputMode="numeric"
                  placeholder="Enter 10-digit mobile number"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  autoComplete="tel"
                />

                <label htmlFor="hrry-pass">Password</label>
                <div className="relative">
                  <input
                    id="hrry-pass"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    autoComplete="current-password"
                    className="pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 right-2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-[#7b7b88] hover:bg-[#ecebff]"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {linkError && <p className="hd-err">{linkError}</p>}

                <button type="submit" disabled={linking} className="hd-btn mt-2 w-full">
                  {linking ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Signing In...</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="h-4 w-4" />
                      <span>Sign In</span>
                    </>
                  )}
                </button>
              </form>
            )}

            <div className="hd-social">
              <a
                href={TELEGRAM_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Send className="h-4 w-4" />
                <span>{TELEGRAM_HANDLE}</span>
              </a>
              <a
                href={YOUTUBE_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="!bg-[#fef2f2] !text-[#dc2626]"
              >
                <Youtube className="h-4 w-4" />
                <span>{YOUTUBE_HANDLE}</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Video Player Modal */}
      <AnimatePresence>
        {activeVideo && (
          <VideoPlayerModal
            key={`video-${activeVideo.lessonId}`}
            request={activeVideo}
            onClose={() => setActiveVideo(null)}
            onSelectLesson={setActiveVideo}
            onOpenPdf={setActivePdf}
          />
        )}
      </AnimatePresence>

      {/* Fullscreen PDF Viewer Modal */}
      <AnimatePresence>
        {activePdf && (
          <PdfViewerModal
            key={`pdf-${activePdf.url}`}
            pdf={activePdf}
            onClose={() => setActivePdf(null)}
          />
        )}
      </AnimatePresence>

      {/* Welcome Community Popup */}
      {sessionChecked && isAuthenticated && !showPostLoginSplash && showWelcomePopup && (
        <WelcomePopupModal onClose={() => setShowWelcomePopup(false)} />
      )}

      {!activeVideo && !activePdf && sessionChecked && !showPostLoginSplash && (
        <WatermarkOverlay
          variant="site"
          tone={isAuthenticated ? 'light' : 'dark'}
        />
      )}
    </>
  );
}
