import { Fragment, useEffect, useRef, useState } from 'react';
import manualMd from 'virtual:manual.md';
import {
  extractSections,
  highlightHtml,
  normalizeQuery,
  parseManual,
  renderManual,
  searchManual,
  type ManualSearchHit,
} from './manualLogic';
import './ManualPage.css';

const CHAPTERS = parseManual(manualMd);
const SECTIONS = extractSections(manualMd);
const BASE_HTML = renderManual(manualMd);
const TOC_IDS = CHAPTERS.flatMap((chapter) => [chapter.id, ...chapter.children.map((child) => child.id)]);

const MANUAL_HREF = `${import.meta.env.BASE_URL}manual`;

function scrollToHeading(id: string): void {
  const target = document.getElementById(id);
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function ManualPage({ version }: { version: string }) {
  const [query, setQuery] = useState('');
  const [highlightTerms, setHighlightTerms] = useState<string[]>([]);
  const [activeId, setActiveId] = useState('');
  const [tocOpen, setTocOpen] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set());
  const tocRef = useRef<HTMLElement>(null);
  const tocOpenRef = useRef<HTMLButtonElement>(null);
  const wasTocOpen = useRef(false);

  const hits: ManualSearchHit[] = query.trim() ? searchManual(SECTIONS, query) : [];
  const html = highlightTerms.length ? highlightHtml(BASE_HTML, highlightTerms) : BASE_HTML;

  useEffect(() => {
    if (tocOpen) tocRef.current?.focus();
    else if (wasTocOpen.current) tocOpenRef.current?.focus();
    wasTocOpen.current = tocOpen;
    if (!tocOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTocOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tocOpen]);

  useEffect(() => {
    let ticking = false;
    let frame = 0;
    const updateActive = () => {
      ticking = false;
      let current = TOC_IDS[0] ?? '';
      for (const id of TOC_IDS) {
        const element = document.getElementById(id);
        if (!element) continue;
        if (element.getBoundingClientRect().top <= 120) current = id;
        else break;
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
        current = TOC_IDS[TOC_IDS.length - 1] ?? current;
      }
      setActiveId(current);
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      frame = requestAnimationFrame(updateActive);
    };
    updateActive();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  function jumpTo(id: string) {
    setActiveId(id);
    setTocOpen(false);
    scrollToHeading(id);
  }

  function toggleChapter(id: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    setHighlightTerms([]);
  }

  function handleHitClick(hit: ManualSearchHit) {
    setHighlightTerms(normalizeQuery(query));
    jumpTo(hit.sectionId);
  }

  return (
    <section id="v-manual" className="view manual-page" aria-label="使用说明书">
      <div className="page-head manual-head">
        <div className="ph-left">
          <h1 className="page-title">使用说明书</h1>
          <span className="manual-version">v{version}</span>
        </div>
        <div className="ph-right manual-tools">
          <input
            type="search"
            className="manual-search"
            aria-label="搜索使用说明书"
            placeholder="搜索关键字或章节名"
            value={query}
            onChange={(event) => handleQueryChange(event.target.value)}
          />
          <a className="manual-open" href={MANUAL_HREF} target="_blank" rel="noopener">
            新窗口打开
          </a>
          <button
            ref={tocOpenRef}
            type="button"
            className="manual-toc-open"
            aria-label="目录"
            aria-expanded={tocOpen}
            aria-controls="manual-toc"
            onClick={() => setTocOpen((open) => !open)}
          >
            目录
          </button>
        </div>
      </div>

      {query.trim() !== '' && (
        <div className="manual-search-results" role="region" aria-label="搜索结果">
          {hits.length === 0 ? (
            <p className="manual-search-empty">未找到匹配内容</p>
          ) : (
            <ul className="manual-hit-list">
              {hits.map((hit, index) => (
                <li key={`${hit.sectionId}-${index}`}>
                  <button
                    type="button"
                    className="manual-hit-item"
                    onClick={() => handleHitClick(hit)}
                  >
                    <span className="manual-hit-title">
                      {hit.chapterTitle}
                      {hit.sectionTitle ? ` › ${hit.sectionTitle}` : ''}
                    </span>
                    <span className="manual-hit-snippet">
                      {hit.snippetHighlighted.map((part, partIndex) =>
                        part.hit ? (
                          <mark key={partIndex} className="manual-hit">
                            {part.text}
                          </mark>
                        ) : (
                          <Fragment key={partIndex}>{part.text}</Fragment>
                        ),
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tocOpen && (
        <button
          type="button"
          className="manual-toc-mask"
          aria-label="关闭目录"
          onClick={() => setTocOpen(false)}
        />
      )}

      <div className="manual-body">
        <aside
          ref={tocRef}
          tabIndex={-1}
          id="manual-toc"
          className={`manual-toc${tocOpen ? ' is-open' : ''}`}
          aria-label="章节目录"
        >
          <nav className="manual-toc-nav" aria-label="说明书目录">
            <ul className="manual-toc-list">
              {CHAPTERS.map((chapter) => {
                const hasChildren = chapter.children.length > 0;
                const collapsed = collapsedIds.has(chapter.id);
                const chapterActive =
                  activeId === chapter.id ||
                  (collapsed && chapter.children.some((child) => child.id === activeId));
                return (
                  <li key={chapter.id} className="manual-toc-chapter">
                    <div className="manual-toc-row">
                      <button
                        type="button"
                        className={`manual-toc-link${chapterActive ? ' is-active' : ''}`}
                        aria-current={chapterActive ? 'location' : undefined}
                        onClick={() => jumpTo(chapter.id)}
                      >
                        {chapter.title}
                      </button>
                      {hasChildren && (
                        <button
                          type="button"
                          className="manual-toc-toggle"
                          aria-label={collapsed ? `展开 ${chapter.title} 子节` : `收起 ${chapter.title} 子节`}
                          aria-expanded={!collapsed}
                          onClick={() => toggleChapter(chapter.id)}
                        >
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        </button>
                      )}
                    </div>
                    {hasChildren && !collapsed && (
                      <ul className="manual-toc-children">
                        {chapter.children.map((child) => (
                          <li key={child.id}>
                            <button
                              type="button"
                              className={`manual-toc-link manual-toc-sub${activeId === child.id ? ' is-active' : ''}`}
                              aria-current={activeId === child.id ? 'location' : undefined}
                              onClick={() => jumpTo(child.id)}
                            >
                              {child.title}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>

        <div className="manual-main">
          <article
            className="manual-article"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      </div>
    </section>
  );
}
