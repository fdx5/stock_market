import { useEffect, useState } from "react";
import { BoardComment, BoardDetail, StockBoardItem, api } from "../api/client";
import { reportMarketBubbleEvent } from "../useActivityTracking";
import StockLogo from "./StockLogo";
import { fetchStockDiscussionBatch, STOCK_DISCUSSION_BATCH_SIZE } from "./discussion/stockDiscussionFeed";
import { decodeHtmlEntities, dedupePosts, type DiscussionPost, type UsSourceMode } from "./discussion/types";

type Market = "kospi" | "kosdaq" | "nasdaq";
const PAGE_SIZE = 10;

export default function MarketBubbleDiscussion({ item, market, colors, onClose }: {
  item: Pick<StockBoardItem,"code"|"name"|"close"|"change_pct">; market: Market; colors: [string, string]; onClose: () => void;
}) {
  const [all, setAll] = useState<DiscussionPost[]>([]);
  const [source, setSource] = useState<UsSourceMode>("toss");
  const [sourceLabel, setSourceLabel] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<BoardDetail | null>(null);
  const [comments, setComments] = useState<BoardComment[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [error, setError] = useState("");
  const [nextOffset, setNextOffset] = useState<string | null>(null);
  const [request, setRequest] = useState<{ offset: string | null }>({ offset: null });
  const start = (page - 1) * PAGE_SIZE;
  const posts = all.slice(start, start + PAGE_SIZE);
  const selectedPost = selected == null ? null : posts[selected];
  const us = market === "nasdaq";

  // Keep the detail page's ordering, deduplication and cursor. Split only
  // for display so the compact panel never guesses an upstream page size.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const offset = request.offset;
    setLoading(true);
    setError("");
    if (!offset) {
      setPage(1);
      setAll([]);
      setNextOffset(null);
      setSourceLabel("");
      setSelected(null);
    }
    fetchStockDiscussionBatch(item.code, us ? "US" : "KR", "STOCK", {
      limit: STOCK_DISCUSSION_BATCH_SIZE, offset, fresh: !offset, source, signal,
    }).then((batch) => {
      if (signal.aborted) return;
      const items = offset ? dedupePosts([...all, ...batch.items]) : batch.items;
      setAll(items);
      setSourceLabel(batch.sourceLabel);
      setNextOffset(batch.nextOffset === offset ? null : batch.nextOffset);
      if (offset && items.length > start + PAGE_SIZE) setPage(page + 1);
    }).catch(() => {
      if (!signal.aborted) setError("토론 게시글을 불러오지 못했습니다.");
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
    // Local paging does not issue a request. Capture the current page only when fetching.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.code, us, source, request]);

  useEffect(() => {
    if (!selectedPost || selectedPost.hasFullBodyInline) return;
    const controller = new AbortController();
    const { signal } = controller;
    api.boardDetail(item.code, selectedPost.id, signal).then((body) => {
      if (!signal.aborted) setDetail(body);
    }).catch(() => {
      if (!signal.aborted) setDetailError("본문을 불러오지 못해 미리보기를 표시합니다.");
    }).finally(() => { if (!signal.aborted) setDetailLoading(false); });
    api.boardComments(item.code, selectedPost.id, signal).then((result) => {
      if (!signal.aborted) setComments(result.items);
    }).catch(() => { /* The post remains readable when comments are unavailable. */ });
    return () => controller.abort();
  }, [item.code, selectedPost]);

  const openPost = (index: number) => {
    const post = posts[index];
    if (!post) return;
    setSelected(index);
    setDetail(null);
    setComments([]);
    setDetailError("");
    setDetailLoading(!post.hasFullBodyInline);
    reportMarketBubbleEvent({ action: "discussion_post", market, code: item.code, name: item.name, detail: post.title });
  };

  const positive = item.change_pct > .04, negative = item.change_pct < -.04;
  const displayPrice = market === "nasdaq"
    ? `$${item.close.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `${Math.round(item.close).toLocaleString("ko-KR")}원`;
  const movePost = (direction: -1 | 1) => {
    if (selected == null) return;
    const next = selected + direction;
    if (next >= 0 && next < posts.length) openPost(next);
  };

  return (
    <aside className="bubble-discussion" style={{ "--panel-light": colors[0], "--panel-dark": colors[1] } as React.CSSProperties} aria-label={`${item.name} 종목토론`}>
      <div className="bubble-discussion-edge" />
      <header className="bubble-discussion-head">
        <div className="bubble-discussion-identity">
          <StockLogo code={item.code} className="bubble-discussion-logo" />
          <div><span>MARKET CONVERSATION</span><h2>{item.name}</h2><p>종목토론 · 최신순</p></div>
        </div>
        <div className="bubble-discussion-quote">
          <strong>{displayPrice}</strong>
          <em className={positive ? "is-up" : negative ? "is-down" : "is-flat"}>{item.change_pct > 0 ? "+" : ""}{item.change_pct.toFixed(2)}%</em>
        </div>
        <button type="button" onClick={onClose} aria-label="종목토론 닫기">×</button>
      </header>

      {selectedPost ? (
        <section className="bubble-discussion-detail" key={selectedPost.id}>
          <button className="bubble-detail-back" type="button" onClick={() => { setSelected(null); setDetail(null); }}>‹ 목록으로</button>
          <div className="bubble-detail-meta"><span>{detail?.author || selectedPost.author}</span><time>{detail?.written_at?.slice(0, 16).replace("T", " ") || selectedPost.dateLabel}</time></div>
          <h3>{detail?.title ? decodeHtmlEntities(detail.title) : selectedPost.title}</h3>
          <div className="bubble-detail-body">
            {detailLoading && <div className="bubble-panel-loading"><i />상세 내용을 불러오는 중</div>}
            {detailError && <div role="alert">{detailError}</div>}
            {(selectedPost.hasFullBodyInline || detailError) && <p>{selectedPost.preview}</p>}
            {detail?.blocks.map((block, index) => block.type === "image" && block.src
              ? <img key={index} src={block.src} alt="게시글 첨부 이미지" />
              : <p key={index}>{decodeHtmlEntities(block.text ?? "")}</p>)}
            {comments.length > 0 && <section className="ob-replies">
              <strong>댓글 {comments.length}</strong>
              {comments.map(comment => <div key={comment.id}>
                <small>{comment.author} · {comment.written_at.slice(0,16).replace("T"," ")}</small>
                <p>{decodeHtmlEntities(comment.text)}</p>
              </div>)}
            </section>}
          </div>
          <nav className="bubble-detail-nav" aria-label="게시글 이동">
            <button type="button" disabled={selected === 0} onClick={() => movePost(-1)}><small>PREVIOUS</small><span>‹ 이전글 보기</span></button>
            <button type="button" disabled={selected === posts.length - 1} onClick={() => movePost(1)}><small>NEXT</small><span>다음글 보기 ›</span></button>
          </nav>
        </section>
      ) : (
        <section className="bubble-discussion-list">
          <div className="ob-discussion-source">
            <span>{sourceLabel || (us ? "미국 종목토론" : "국내 종목토론")}</span>
            {us && <select aria-label="토론 출처" value={source} onChange={event => {
              setSource(event.target.value as UsSourceMode);
              setRequest({ offset: null });
            }}>
              <option value="toss">토스증권</option>
              <option value="naver">네이버페이 증권</option>
            </select>}
            <button type="button" disabled={loading} onClick={() => setRequest({ offset: null })}>새로고침</button>
          </div>
          <div className="bubble-post-scroll" key={page}>
          {loading && <div className="bubble-panel-loading"><i />토론 신호를 불러오는 중</div>}
          {error && <div className="bubble-panel-error">{error}</div>}
          {!loading && posts.map((post, index) => (
            <button type="button" key={post.id} onClick={() => openPost(index)}>
              <span className="bubble-post-number">{String(start + index + 1).padStart(2, "0")}</span>
              <span className="bubble-post-copy"><strong>{post.title}</strong><small>{post.author} · {post.dateLabel}</small></span>
              <span className="bubble-post-stats">조회 {post.views.toLocaleString()}<br />공감 {post.likes.toLocaleString()}</span>
              <i>›</i>
            </button>
          ))}
          {!loading && !error && posts.length === 0 && <div className="bubble-panel-empty">등록된 토론 게시글이 없습니다.</div>}
          </div>
          <nav className="bubble-list-pagination" aria-label="게시글 페이지">
            <button type="button" disabled={loading || page === 1} onClick={() => setPage((p) => p - 1)}>‹ 이전</button>
            <span><b>{page}</b> PAGE</span>
            <button type="button" disabled={loading || (!nextOffset && all.length <= start + PAGE_SIZE)} onClick={() => {
              if (all.length > start + PAGE_SIZE) setPage(page + 1);
              else if (nextOffset) setRequest({ offset: nextOffset });
            }}>다음 ›</button>
          </nav>
        </section>
      )}
    </aside>
  );
}
