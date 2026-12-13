import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  ChevronRight,
  FileText,
  FolderOpen,
  Layers,
  Link2,
  Play,
  Radio,
  RefreshCw,
  Send,
  Video,
} from 'lucide-react';
import {
  BatchItem,
  ChapterItem,
  ConceptItem,
  LessonItem,
  LiveClassItem,
  LiveClassesResponse,
  PdfAttachment,
  PortalRequestError,
  SubjectItem,
  TELEGRAM_CHANNEL_URL,
  fetchChapters,
  fetchConcepts,
  fetchLessons,
  fetchLiveClasses,
  fetchSubjects,
} from '../services/portalApi';
import { ResilientThumbnail } from './ResilientThumbnail';
import { ActiveVideoRequest, PlaylistLessonItem } from './VideoPlayerModal';

interface BatchWorkspaceProps {
  batch: BatchItem;
  onBack: () => void;
  onPlayVideo: (req: ActiveVideoRequest) => void;
  onOpenPdf: (pdf: PdfAttachment) => void;
  onOpenAccountSheet: () => void;
}

type WorkspaceMode = 'content' | 'live';
type DrillLevel = 'subjects' | 'chapters' | 'concepts' | 'lessons';
type LiveFilter = 'live' | 'upcoming' | 'recorded';

export const BatchWorkspace: React.FC<BatchWorkspaceProps> = ({
  batch,
  onBack,
  onPlayVideo,
  onOpenPdf,
  onOpenAccountSheet,
}) => {
  const [mode, setMode] = useState<WorkspaceMode>('content');

  const [level, setLevel] = useState<DrillLevel>('subjects');
  const [selectedSubject, setSelectedSubject] = useState<SubjectItem | null>(null);
  const [selectedChapter, setSelectedChapter] = useState<ChapterItem | null>(null);
  const [selectedConcept, setSelectedConcept] = useState<ConceptItem | null>(null);

  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [chapters, setChapters] = useState<ChapterItem[]>([]);
  const [concepts, setConcepts] = useState<ConceptItem[]>([]);
  const [lessons, setLessons] = useState<LessonItem[]>([]);

  const [contentLoading, setContentLoading] = useState(true);
  const [contentError, setContentError] = useState<string | null>(null);
  const [contentNeedsLink, setContentNeedsLink] = useState(false);

  const [liveData, setLiveData] = useState<LiveClassesResponse | null>(null);
  const [liveTab, setLiveTab] = useState<LiveFilter>('live');
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveNeedsLink, setLiveNeedsLink] = useState(false);

  const loadSubjects = useCallback(async () => {
    setContentLoading(true);
    setContentError(null);
    setContentNeedsLink(false);
    try {
      const list = await fetchSubjects(batch.id);
      setSubjects(list);
      setLevel('subjects');
      setSelectedSubject(null);
      setSelectedChapter(null);
      setSelectedConcept(null);
    } catch (err: unknown) {
      setContentNeedsLink(err instanceof PortalRequestError && Boolean(err.needsAccountLink));
      setContentError(
        err instanceof Error ? err.message : 'Unable to load subjects.'
      );
    } finally {
      setContentLoading(false);
    }
  }, [batch.id]);

  useEffect(() => {
    loadSubjects();
  }, [loadSubjects]);

  const loadLive = useCallback(async () => {
    setLiveLoading(true);
    setLiveError(null);
    setLiveNeedsLink(false);
    try {
      const data = await fetchLiveClasses(batch.id);
      setLiveData(data);
      if (data.live.length > 0) {
        setLiveTab('live');
      } else if (data.upcoming.length > 0) {
        setLiveTab('upcoming');
      } else if (data.recorded.length > 0) {
        setLiveTab('recorded');
      }
    } catch (err: unknown) {
      setLiveNeedsLink(err instanceof PortalRequestError && Boolean(err.needsAccountLink));
      setLiveError(
        err instanceof Error ? err.message : 'Unable to load live classes.'
      );
    } finally {
      setLiveLoading(false);
    }
  }, [batch.id]);

  useEffect(() => {
    if (mode === 'live' && !liveData && !liveLoading) {
      loadLive();
    }
  }, [mode, liveData, liveLoading, loadLive]);

  const openSubject = async (subject: SubjectItem) => {
    setSelectedSubject(subject);
    setSelectedChapter(null);
    setSelectedConcept(null);
    setContentLoading(true);
    setContentError(null);
    setContentNeedsLink(false);
    try {
      const list = await fetchChapters(batch.id, subject.id);
      setChapters(list);
      setLevel('chapters');
    } catch (err: unknown) {
      setContentNeedsLink(err instanceof PortalRequestError && Boolean(err.needsAccountLink));
      setContentError(
        err instanceof Error ? err.message : 'Unable to load chapters.'
      );
    } finally {
      setContentLoading(false);
    }
  };

  const openChapter = async (chapter: ChapterItem) => {
    if (!selectedSubject) return;
    setSelectedChapter(chapter);
    setSelectedConcept(null);
    setContentLoading(true);
    setContentError(null);
    setContentNeedsLink(false);
    try {
      const folderList = await fetchConcepts(batch.id, selectedSubject.id, chapter.id);
      setConcepts(folderList);
      if (folderList.length > 0) {
        setLevel('concepts');
      } else {
        const directLessons = await fetchLessons(batch.id, selectedSubject.id, chapter.id);
        setLessons(directLessons);
        setLevel('lessons');
      }
    } catch (err: unknown) {
      setContentNeedsLink(err instanceof PortalRequestError && Boolean(err.needsAccountLink));
      setContentError(
        err instanceof Error ? err.message : 'Unable to load chapter contents.'
      );
    } finally {
      setContentLoading(false);
    }
  };

  const openConcept = async (concept: ConceptItem) => {
    if (!selectedSubject || !selectedChapter) return;
    setSelectedConcept(concept);
    setContentLoading(true);
    setContentError(null);
    setContentNeedsLink(false);
    try {
      const list = await fetchLessons(
        batch.id,
        selectedSubject.id,
        selectedChapter.id,
        concept.id
      );
      setLessons(list);
      setLevel('lessons');
    } catch (err: unknown) {
      setContentNeedsLink(err instanceof PortalRequestError && Boolean(err.needsAccountLink));
      setContentError(
        err instanceof Error ? err.message : 'Unable to load lectures and notes.'
      );
    } finally {
      setContentLoading(false);
    }
  };

  const stepUpOneLevel = () => {
    if (level === 'lessons') {
      if (selectedConcept && concepts.length > 0) {
        setSelectedConcept(null);
        setLevel('concepts');
      } else if (selectedSubject) {
        setSelectedChapter(null);
        setSelectedConcept(null);
        setLevel('chapters');
      }
    } else if (level === 'concepts') {
      setSelectedChapter(null);
      setLevel('chapters');
    } else if (level === 'chapters') {
      setSelectedSubject(null);
      setLevel('subjects');
    } else {
      onBack();
    }
  };

  const handleTopBack = () => {
    if (mode === 'live') {
      onBack();
      return;
    }
    stepUpOneLevel();
  };

  const retryCurrentLevel = () => {
    if (level === 'subjects' || !selectedSubject) {
      loadSubjects();
    } else if (level === 'chapters' || !selectedChapter) {
      openSubject(selectedSubject);
    } else if (level === 'concepts' || !selectedConcept) {
      openChapter(selectedChapter);
    } else {
      openConcept(selectedConcept);
    }
  };

  const activeLiveItems: LiveClassItem[] = useMemo(() => {
    if (!liveData) return [];
    if (liveTab === 'live') return liveData.live;
    if (liveTab === 'upcoming') return liveData.upcoming;
    return liveData.recorded;
  }, [liveData, liveTab]);

  const folderLabel = useMemo(() => {
    const parts: string[] = [];
    if (selectedSubject) parts.push(selectedSubject.name);
    if (selectedChapter) parts.push(selectedChapter.name);
    if (selectedConcept) parts.push(selectedConcept.name);
    return parts.join(' › ');
  }, [selectedSubject, selectedChapter, selectedConcept]);

  const videoPlaylist: PlaylistLessonItem[] = useMemo(() => {
    if (mode === 'live') {
      return activeLiveItems.map((item) => ({
        id: item.id,
        title: item.title,
        thumbnail: item.thumbnail,
        duration: item.startsAt,
        isLive: true,
        pdfs: item.pdfs,
      }));
    }
    return lessons
      .filter((l) => l.type !== 'pdf')
      .map((item) => ({
        id: item.id,
        title: item.title,
        thumbnail: item.thumbnail,
        duration: item.duration,
        isLive: false,
        pdfs: item.pdfs,
      }));
  }, [mode, activeLiveItems, lessons]);

  return (
    <div>
      {/* Sticky Royal Blue Batch Bar */}
      <header className="hd-bar">
        <button
          type="button"
          onClick={handleTopBack}
          aria-label={mode === 'content' && level !== 'subjects' ? 'Go back' : 'Back to all batches'}
          className="hd-bar-back min-w-0 flex-1"
        >
          <span className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2.5 text-xs font-bold text-white">
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span>Back</span>
          </span>
          <span className="hd-bar-title">{batch.title}</span>
        </button>

        <div className="hd-bar-right">
          <a
            href={TELEGRAM_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Join Telegram"
            className="hd-ibtn"
          >
            <Send className="h-4.5 w-4.5" />
          </a>
        </div>
      </header>

      <div className="hd-page">
        {/* Mode Tabs */}
        <div className="hd-tabs hd-tabs2">
          <button
            type="button"
            onClick={() => setMode('content')}
            className={mode === 'content' ? 'on' : ''}
          >
            <FolderOpen className="h-4 w-4 shrink-0" />
            <span>Folders &amp; Lectures</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('live')}
            className={mode === 'live' ? 'on' : ''}
          >
            <Radio className="h-4 w-4 shrink-0" />
            <span>Live Classes</span>
          </button>
        </div>

        {/* Clickable Breadcrumb Trail */}
        {mode === 'content' && selectedSubject && (
          <nav
            aria-label="Folder navigation"
            className="mb-3 flex flex-wrap items-center gap-1.5 px-1 text-xs font-semibold text-[#7b7b88]"
          >
            <button
              type="button"
              onClick={loadSubjects}
              className="text-[#3338c9] hover:underline"
            >
              Subjects
            </button>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            <button
              type="button"
              onClick={() => openSubject(selectedSubject)}
              className={`max-w-[160px] truncate ${
                level === 'chapters' ? 'text-[#1f1f2b]' : 'text-[#3338c9] hover:underline'
              }`}
            >
              {selectedSubject.name}
            </button>
            {selectedChapter && (
              <>
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                <button
                  type="button"
                  onClick={() => openChapter(selectedChapter)}
                  className={`max-w-[160px] truncate ${
                    level === 'concepts' || (level === 'lessons' && !selectedConcept)
                      ? 'text-[#1f1f2b]'
                      : 'text-[#3338c9] hover:underline'
                  }`}
                >
                  {selectedChapter.name}
                </button>
              </>
            )}
            {selectedConcept && (
              <>
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                <span className="max-w-[160px] truncate text-[#1f1f2b]">
                  {selectedConcept.name}
                </span>
              </>
            )}
          </nav>
        )}

        {/* COURSE CONTENT MODE */}
        {mode === 'content' && (
          <div>
            {contentLoading && (
              <div className="hd-skel-wrap">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="hd-skel h-[78px] w-full" />
                ))}
              </div>
            )}

            {!contentLoading && contentError && (
              <div className="hd-empty">
                {contentNeedsLink ? (
                  <Link2 className="h-8 w-8 text-[#3338c9]" />
                ) : (
                  <AlertCircle className="h-8 w-8 text-rose-500" />
                )}
                <p className="max-w-md text-xs text-[#6e6e7c] sm:text-sm">
                  {contentError}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {contentNeedsLink && (
                    <button type="button" onClick={onOpenAccountSheet} className="hd-btn">
                      <Link2 className="h-4 w-4" />
                      <span>Connect RWA Account</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={retryCurrentLevel}
                    className={contentNeedsLink ? 'hd-view hd-ghost min-h-[44px]' : 'hd-btn'}
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Retry</span>
                  </button>
                </div>
              </div>
            )}

            {/* LEVEL 1: SUBJECTS */}
            {!contentLoading && !contentError && level === 'subjects' && (
              <>
                {subjects.length === 0 ? (
                  <div className="hd-empty">
                    <BookOpen className="h-8 w-8 text-[#8446d6]" />
                    <p>No subjects uploaded yet. Check Live Classes tab!</p>
                  </div>
                ) : (
                  <div className="hd-list hd-list-grid">
                    {subjects.map((subject) => (
                      <button
                        key={subject.id}
                        type="button"
                        onClick={() => openSubject(subject)}
                        className="hd-row"
                      >
                        <div className="hd-row-ic">
                          <ResilientThumbnail
                            src={subject.thumbnail}
                            alt={subject.name}
                            variant="folder"
                            compact
                            className="h-full w-full"
                          />
                        </div>
                        <div className="hd-row-tx">
                          <span className="hd-row-title">{subject.name}</span>
                          <span className="hd-row-meta">Tap to view chapters</span>
                        </div>
                        <ChevronRight className="hd-row-go h-5 w-5" />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* LEVEL 2: CHAPTERS */}
            {!contentLoading && !contentError && level === 'chapters' && (
              <>
                {chapters.length === 0 ? (
                  <div className="hd-empty">
                    <Layers className="h-8 w-8 text-[#8446d6]" />
                    <p>No chapters uploaded under this subject yet.</p>
                  </div>
                ) : (
                  <div className="hd-list hd-list-grid">
                    {chapters.map((chapter) => (
                      <button
                        key={chapter.id}
                        type="button"
                        onClick={() => openChapter(chapter)}
                        className="hd-row"
                      >
                        <div className="hd-row-ic">
                          <ResilientThumbnail
                            src={chapter.thumbnail}
                            alt={chapter.name}
                            variant="folder"
                            compact
                            className="h-full w-full"
                          />
                        </div>
                        <div className="hd-row-tx">
                          <span className="hd-row-title">{chapter.name}</span>
                          <span className="hd-row-meta">Tap to open folder</span>
                        </div>
                        <ChevronRight className="hd-row-go h-5 w-5" />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* LEVEL 3: CONCEPTS / SUBFOLDERS */}
            {!contentLoading && !contentError && level === 'concepts' && (
              <div className="hd-list hd-list-grid">
                {concepts.map((concept) => (
                  <button
                    key={concept.id}
                    type="button"
                    onClick={() => openConcept(concept)}
                    className="hd-row"
                  >
                    <div className="hd-row-ic">
                      <ResilientThumbnail
                        src={concept.thumbnail}
                        alt={concept.name}
                        variant="folder"
                        compact
                        className="h-full w-full"
                      />
                    </div>
                    <div className="hd-row-tx">
                      <span className="hd-row-title">{concept.name}</span>
                      <span className="hd-row-meta">Tap to view lectures &amp; notes</span>
                    </div>
                    <ChevronRight className="hd-row-go h-5 w-5" />
                  </button>
                ))}
              </div>
            )}

            {/* LEVEL 4: LECTURES & PDFs */}
            {!contentLoading && !contentError && level === 'lessons' && (
              <>
                {lessons.length === 0 ? (
                  <div className="hd-empty">
                    <Video className="h-8 w-8 text-[#3338c9]" />
                    <p>No lectures or notes available in this folder yet.</p>
                  </div>
                ) : (
                  <div className="hd-list hd-list-grid">
                    {lessons.map((lesson) => {
                      const isPdfOnly = lesson.type === 'pdf';
                      const openPrimary = () => {
                        if (isPdfOnly) {
                          if (lesson.pdfs[0]) onOpenPdf(lesson.pdfs[0]);
                        } else {
                          onPlayVideo({
                            batchId: batch.id,
                            lessonId: lesson.id,
                            title: lesson.title,
                            isLive: false,
                            initialPdfs: lesson.pdfs,
                            thumbnail: lesson.thumbnail,
                            folderLabel,
                            playlist: videoPlaylist,
                          });
                        }
                      };

                      return (
                        <article key={lesson.id} className="hd-lec">
                          <button
                            type="button"
                            onClick={openPrimary}
                            aria-label={lesson.title}
                            className="hd-thumb"
                          >
                            <ResilientThumbnail
                              src={lesson.thumbnail}
                              alt={lesson.title}
                              variant={isPdfOnly ? 'pdf' : 'video'}
                              compact
                              className="h-full w-full"
                            />
                            <span className="hd-thumb-play">
                              {isPdfOnly ? (
                                <FileText className="h-4 w-4 text-amber-600" />
                              ) : (
                                <Play className="ml-0.5 h-4 w-4 fill-[#3338c9]" />
                              )}
                            </span>
                            {lesson.duration && <em>{lesson.duration}</em>}
                          </button>

                          <div className="hd-lec-tx">
                            <h4 onClick={openPrimary}>{lesson.title}</h4>
                            {lesson.date && (
                              <span className="text-[11.5px] font-medium text-[#7b7b88]">
                                {lesson.date}
                              </span>
                            )}
                            <div className="hd-lec-act">
                              {!isPdfOnly && (
                                <button
                                  type="button"
                                  onClick={openPrimary}
                                  className="hd-view"
                                >
                                  <Play className="h-3.5 w-3.5 fill-white" />
                                  <span>Watch</span>
                                </button>
                              )}

                              {lesson.pdfs.map((pdf) => (
                                <button
                                  key={pdf.url}
                                  type="button"
                                  onClick={() => onOpenPdf(pdf)}
                                  className="hd-view hd-ghost"
                                >
                                  <FileText className="h-3.5 w-3.5 shrink-0" />
                                  <span className="max-w-[130px] truncate">{pdf.label}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* LIVE CLASSES MODE */}
        {mode === 'live' && (
          <div>
            <div className="hd-tabs hd-tabs2">
              <button
                type="button"
                onClick={() => setLiveTab('live')}
                className={liveTab === 'live' ? 'on' : ''}
              >
                Live ({liveData?.live.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setLiveTab('upcoming')}
                className={liveTab === 'upcoming' ? 'on' : ''}
              >
                Upcoming ({liveData?.upcoming.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setLiveTab('recorded')}
                className={liveTab === 'recorded' ? 'on' : ''}
              >
                Recorded ({liveData?.recorded.length ?? 0})
              </button>
            </div>

            {liveLoading && (
              <div className="hd-skel-wrap">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div key={idx} className="hd-skel h-[94px] w-full" />
                ))}
              </div>
            )}

            {!liveLoading && liveError && (
              <div className="hd-empty">
                {liveNeedsLink ? (
                  <Link2 className="h-8 w-8 text-[#3338c9]" />
                ) : (
                  <AlertCircle className="h-8 w-8 text-rose-500" />
                )}
                <p className="max-w-md text-xs text-[#6e6e7c] sm:text-sm">{liveError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {liveNeedsLink && (
                    <button type="button" onClick={onOpenAccountSheet} className="hd-btn">
                      <Link2 className="h-4 w-4" />
                      <span>Connect RWA Account</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={loadLive}
                    className={liveNeedsLink ? 'hd-view hd-ghost min-h-[44px]' : 'hd-btn'}
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Retry</span>
                  </button>
                </div>
              </div>
            )}

            {!liveLoading && !liveError && activeLiveItems.length === 0 && (
              <div className="hd-empty">
                <Radio className="h-8 w-8 text-[#3338c9]" />
                <p>No {liveTab} sessions scheduled right now.</p>
              </div>
            )}

            {!liveLoading && !liveError && activeLiveItems.length > 0 && (
              <div className="hd-list hd-list-grid">
                {activeLiveItems.map((item) => {
                  const openLiveVideo = () =>
                    onPlayVideo({
                      batchId: batch.id,
                      lessonId: item.id,
                      title: item.title,
                      isLive: true,
                      initialPdfs: item.pdfs,
                      thumbnail: item.thumbnail,
                      folderLabel: 'Live Classes',
                      playlist: videoPlaylist,
                    });

                  return (
                    <article key={item.id} className="hd-lec">
                      <button
                        type="button"
                        onClick={openLiveVideo}
                        aria-label={item.title}
                        className="hd-thumb"
                      >
                        <ResilientThumbnail
                          src={item.thumbnail}
                          alt={item.title}
                          variant="live"
                          compact
                          className="h-full w-full"
                        />
                        <span className="hd-thumb-play">
                          <Play className="ml-0.5 h-4 w-4 fill-[#3338c9]" />
                        </span>
                        {liveTab === 'live' && <em>LIVE</em>}
                      </button>

                      <div className="hd-lec-tx">
                        <h4 onClick={openLiveVideo}>{item.title}</h4>
                        <span className="text-[11.5px] font-semibold text-[#7b7b88]">
                          {liveTab === 'live'
                            ? 'Live Now'
                            : liveTab === 'upcoming'
                            ? 'Upcoming Class'
                            : 'Recorded Class'}
                          {item.startsAt ? ` · ${item.startsAt}` : ''}
                        </span>
                        <div className="hd-lec-act">
                          <button type="button" onClick={openLiveVideo} className="hd-view">
                            <Play className="h-3.5 w-3.5 fill-white" />
                            <span>{liveTab === 'live' ? 'Join Live' : 'Watch'}</span>
                          </button>

                          {item.pdfs.map((pdf) => (
                            <button
                              key={pdf.url}
                              type="button"
                              onClick={() => onOpenPdf(pdf)}
                              className="hd-view hd-ghost"
                            >
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              <span className="max-w-[130px] truncate">{pdf.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
