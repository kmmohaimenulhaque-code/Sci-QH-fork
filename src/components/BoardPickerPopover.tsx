import { useEffect, useMemo, useState } from "react";
import type { CaseBoard } from "../lib/case-board";

interface BoardPickerPopoverProps {
  boards: CaseBoard[];
  lastUsedBoardId?: string;
  itemCanonicalKey?: string;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (title: string) => void;
  onClose: () => void;
}

export function BoardPickerPopover({
  boards,
  lastUsedBoardId,
  itemCanonicalKey,
  onSelectBoard,
  onCreateBoard,
  onClose,
}: BoardPickerPopoverProps) {
  const [filter, setFilter] = useState("");
  const [newTitle, setNewTitle] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const lastUsed = useMemo(
    () => boards.find((b) => b.id === lastUsedBoardId) ?? null,
    [boards, lastUsedBoardId],
  );

  const visibleBoards = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return boards;
    return boards.filter((b) => b.title.toLowerCase().includes(q));
  }, [boards, filter]);

  return (
    <div
      className="board-picker-popover"
      role="dialog"
      aria-label="Choose Case Board"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="board-picker-popover__head">
        <strong>Choose Case Board</strong>
        <button type="button" className="board-picker-popover__close" aria-label="Close board picker" onClick={onClose}>
          ✕
        </button>
      </div>

      {lastUsed && (
        <button
          type="button"
          className="board-picker-popover__last"
          onClick={() => onSelectBoard(lastUsed.id)}
        >
          Pin to Last Used: <strong>{lastUsed.title}</strong> ({lastUsed.pins.length} pins)
        </button>
      )}

      {boards.length > 5 && (
        <input
          type="search"
          className="cb-search"
          aria-label="Filter boards"
          placeholder="Search boards..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}

      <div className="board-picker-popover__list" role="listbox" aria-label="Available Case Boards">
        {visibleBoards.length === 0 ? (
          <p className="books-muted" style={{ margin: "6px 0" }}>
            {boards.length === 0 ? "No boards yet — create one below." : "No matching boards."}
          </p>
        ) : (
          visibleBoards.map((b) => {
            const alreadyPinned = Boolean(
              itemCanonicalKey && b.pins.some((p) => p.sourceRef?.canonicalKey === itemCanonicalKey),
            );
            return (
              <button
                key={b.id}
                type="button"
                role="option"
                aria-selected={b.id === lastUsedBoardId}
                className="board-picker-popover__item"
                onClick={() => onSelectBoard(b.id)}
              >
                <span>{b.title}</span>
                <small>
                  {b.pins.length} pins, {b.wires.length} wires
                  {alreadyPinned ? " · Pinned" : ""}
                </small>
              </button>
            );
          })
        )}
      </div>

      <form
        className="board-picker-popover__new"
        onSubmit={(e) => {
          e.preventDefault();
          const t = newTitle.trim();
          if (!t) return;
          onCreateBoard(t);
          setNewTitle("");
        }}
      >
        <input
          type="text"
          aria-label="New board title"
          placeholder="New board title..."
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
        />
        <button type="submit" className="cb-btn" disabled={!newTitle.trim()}>
          + Create &amp; Pin
        </button>
      </form>
    </div>
  );
}

interface ActionToastProps {
  message: string;
  onOpenBoard?: () => void;
  onChangeBoard?: () => void;
  onUndo?: () => void;
  onDismiss: () => void;
}

export function ActionToast({
  message,
  onOpenBoard,
  onChangeBoard,
  onUndo,
  onDismiss,
}: ActionToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, 6000);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);

  return (
    <div className="action-toast" role="status" aria-live="polite">
      <span>{message}</span>
      <div className="action-toast__actions">
        {onOpenBoard && (
          <button type="button" onClick={onOpenBoard}>
            Open Board
          </button>
        )}
        {onChangeBoard && (
          <button type="button" onClick={onChangeBoard}>
            Change
          </button>
        )}
        {onUndo && (
          <button type="button" onClick={onUndo}>
            Undo
          </button>
        )}
        <button type="button" aria-label="Dismiss notification" onClick={onDismiss}>
          ✕
        </button>
      </div>
    </div>
  );
}
