import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronsUpDown,
  GripVertical,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  MAX_CHOICE_OPTIONS,
  MIN_CHOICE_OPTIONS,
  MIN_SCORE_LEVELS,
  createUid,
} from '../models/shared';
import type { DecisionModelAdapter, QuestionDraft, QuestionType } from '../types/decisions';
import { AutoGrowTextarea } from './AutoGrowTextarea';

interface DecisionsSidebarProps {
  modelAdapter: DecisionModelAdapter;
  questions: QuestionDraft[];
  questionErrors: Record<string, string>;
  showValidationErrors: boolean;
  onAddQuestion: () => void;
  onUpdateQuestion: (uid: string, updater: (prev: QuestionDraft) => QuestionDraft) => void;
  onDeleteQuestion: (uid: string) => void;
}

function getDecisionTypes(binaryTypeLabel: string): Array<{
  value: QuestionType;
  label: string;
  description: string;
}> {
  return [
    {
      value: 'noul',
      label: binaryTypeLabel,
      description: 'Returns the probability that your statement is true, from 0% to 100%.',
    },
    {
      value: 'choice',
      label: 'Choice',
      description: 'Selects a choice and returns probabilities for each option.',
    },
    {
      value: 'score',
      label: 'Score',
      description: 'Evaluates your input against the ordered levels.',
    },
  ];
}

function DecisionTypeDropdown({
  binaryTypeLabel,
  value,
  onChange,
}: {
  binaryTypeLabel: string;
  value: QuestionType;
  onChange: (next: QuestionType) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const decisionTypes = getDecisionTypes(binaryTypeLabel);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const current = decisionTypes.find((t) => t.value === value) ?? decisionTypes[1];

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-40 sm:w-44 flex items-center justify-between gap-2 rounded-lg bg-[#161616] border border-neutral-800 hover:border-neutral-600 px-3 py-1.5 text-[18px] font-medium text-white transition-colors"
      >
        <span className="truncate">{current.label}</span>
        <ChevronsUpDown className="w-4 h-4 text-neutral-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 z-40 w-[min(340px,calc(100vw-24px))] rounded-xl bg-[#1c1c1c] border border-neutral-700/90 shadow-2xl p-1.5 space-y-1">
          {decisionTypes.map((item) => {
            const active = item.value === value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => {
                  onChange(item.value);
                  setOpen(false);
                }}
                className={`w-full text-left rounded-lg px-3 py-2.5 transition-colors flex items-start gap-2.5 ${
                  active ? 'bg-neutral-800 text-white' : 'text-neutral-200 hover:bg-neutral-800/60'
                }`}
              >
                <span className="mt-1 w-4 shrink-0">
                  {active && <Check className="w-4 h-4 text-white" />}
                </span>
                <div className="min-w-0">
                  <div className="text-[18px] font-semibold text-white">{item.label}</div>
                  <div className="mt-0.5 text-[18px] leading-snug text-neutral-400">
                    {item.description}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export const DecisionsSidebar: React.FC<DecisionsSidebarProps> = ({
  modelAdapter,
  questions,
  questionErrors,
  showValidationErrors,
  onAddQuestion,
  onUpdateQuestion,
  onDeleteQuestion,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<{ qUid: string; fromIdx: number } | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<{ qUid: string; idx: number } | null>(null);

  const maxQuestions = modelAdapter.maxQuestions;
  const maxScoreLevels = modelAdapter.maxScoreLevels;

  const handleAddAndScroll = () => {
    onAddQuestion();
    requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTo({
          top: scrollContainerRef.current.scrollHeight,
          behavior: 'smooth',
        });
      }
    });
  };

  return (
    <aside className="flex flex-col h-full min-h-0 w-full max-w-full bg-[#111111] lg:border-r border-neutral-800/90 text-[18px]">
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-0 overflow-y-auto lg:overflow-y-scroll overflow-x-hidden divide-y divide-neutral-800/90"
      >
        {questions.map((q, qIndex) => {
          const cardError = showValidationErrors ? questionErrors[q.uid] : undefined;

          return (
            <div key={q.uid} className="px-3 py-3 space-y-3">
              {/* Decision Title + Key/Name + Delete */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <span className="text-[18px] font-semibold text-white whitespace-nowrap shrink-0">
                    Decision {qIndex + 1}
                  </span>
                  <input
                    type="text"
                    value={q.id}
                    onChange={(e) =>
                      onUpdateQuestion(q.uid, (prev) => ({ ...prev, id: e.target.value }))
                    }
                    aria-label={`Decision ${qIndex + 1} key`}
                    placeholder={`decision_${qIndex + 1}`}
                    className="min-w-0 flex-1 bg-transparent border border-transparent hover:border-neutral-800 focus:border-neutral-600 focus:bg-[#161616] rounded px-1.5 py-0.5 text-[18px] font-mono text-neutral-400 focus:text-white focus:outline-none transition-colors"
                  />
                </div>

                {questions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteQuestion(q.uid)}
                    title="Delete decision"
                    className="p-1.5 rounded-md text-neutral-500 hover:text-white hover:bg-neutral-800/70 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Decision type selector */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[18px] font-medium text-neutral-300 whitespace-nowrap">
                  Decision type
                </span>
                <DecisionTypeDropdown
                  binaryTypeLabel={modelAdapter.binaryTypeLabel}
                  value={q.type}
                  onChange={(nextType) =>
                    onUpdateQuestion(q.uid, (prev) => ({ ...prev, type: nextType }))
                  }
                />
              </div>

              {/* Full-width spacious Instructions box with internal vertical scroll */}
              <div className="relative rounded-xl bg-[#161616] border border-neutral-800 focus-within:border-neutral-600 transition-colors">
                <AutoGrowTextarea
                  minRows={5}
                  maxHeightPx={260}
                  value={q.instructions}
                  onChange={(e) =>
                    onUpdateQuestion(q.uid, (prev) => ({
                      ...prev,
                      instructions: e.target.value,
                    }))
                  }
                  placeholder="Instructions"
                  className={`w-full min-h-[144px] bg-transparent px-3 pt-2.5 ${
                    modelAdapter.supportsJsonInstructions ? 'pb-8' : 'pb-2.5'
                  } text-[18px] leading-snug text-white placeholder:text-neutral-500 focus:outline-none ${
                    modelAdapter.supportsJsonInstructions && q.instructionsMode === 'json'
                      ? 'font-mono'
                      : 'font-sans'
                  }`}
                />
                {modelAdapter.supportsJsonInstructions && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateQuestion(q.uid, (prev) => ({
                        ...prev,
                        instructionsMode: prev.instructionsMode === 'text' ? 'json' : 'text',
                      }))
                    }
                    title="Toggle JSON object/array instructions"
                    className={`absolute bottom-1.5 right-2 px-2 py-0.5 rounded text-[18px] font-mono leading-tight transition-colors ${
                      q.instructionsMode === 'json'
                        ? 'bg-white text-black font-semibold'
                        : 'text-neutral-500 hover:text-neutral-200'
                    }`}
                  >
                    JSON
                  </button>
                )}
              </div>

              {/* NOUL optional criteria */}
              {q.type === 'noul' && modelAdapter.supportsNoulCriteria && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateQuestion(q.uid, (prev) => ({
                        ...prev,
                        noulUseCriteria: !prev.noulUseCriteria,
                      }))
                    }
                    className="text-[18px] text-neutral-400 hover:text-white transition-colors"
                  >
                    {q.noulUseCriteria ? 'Hide criteria' : '+ Add optional true / false criteria'}
                  </button>

                  {q.noulUseCriteria && (
                    <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                      <AutoGrowTextarea
                        minRows={1}
                        value={q.noulTrueValue}
                        onChange={(e) =>
                          onUpdateQuestion(q.uid, (prev) => ({
                            ...prev,
                            noulTrueValue: e.target.value,
                          }))
                        }
                        placeholder="True (near 100%) meaning..."
                        className="w-full rounded-lg bg-[#161616] border border-neutral-800 focus:border-neutral-600 px-3 py-2 text-[18px] leading-snug text-white placeholder:text-neutral-500 focus:outline-none"
                      />
                      <AutoGrowTextarea
                        minRows={1}
                        value={q.noulFalseValue}
                        onChange={(e) =>
                          onUpdateQuestion(q.uid, (prev) => ({
                            ...prev,
                            noulFalseValue: e.target.value,
                          }))
                        }
                        placeholder="False (near 0%) meaning..."
                        className="w-full rounded-lg bg-[#161616] border border-neutral-800 focus:border-neutral-600 px-3 py-2 text-[18px] leading-snug text-white placeholder:text-neutral-500 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* CHOICE options with internal vertical scroll */}
              {q.type === 'choice' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[18px]">
                    <span className="font-medium text-neutral-200">Options</span>
                    <span className="text-neutral-500">Choose one</span>
                  </div>

                  <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                    {q.choiceCriteria.map((opt, optIdx) => (
                      <div
                        key={opt.uid}
                        className="rounded-lg bg-[#161616] border border-neutral-800/90 focus-within:border-neutral-600 px-2.5 py-2 flex items-start gap-2 transition-colors"
                      >
                        <div className="flex-1 min-w-0 space-y-1">
                          <AutoGrowTextarea
                            minRows={1}
                            value={opt.optionId}
                            onChange={(e) =>
                              onUpdateQuestion(q.uid, (prev) => ({
                                ...prev,
                                choiceCriteria: prev.choiceCriteria.map((c) =>
                                  c.uid === opt.uid ? { ...c, optionId: e.target.value } : c
                                ),
                              }))
                            }
                            placeholder={`Option ${optIdx + 1} label`}
                            className="w-full bg-transparent text-[18px] leading-snug font-medium text-white placeholder:text-neutral-500 focus:outline-none"
                          />
                          <AutoGrowTextarea
                            minRows={1}
                            value={opt.description}
                            onChange={(e) =>
                              onUpdateQuestion(q.uid, (prev) => ({
                                ...prev,
                                choiceCriteria: prev.choiceCriteria.map((c) =>
                                  c.uid === opt.uid ? { ...c, description: e.target.value } : c
                                ),
                              }))
                            }
                            placeholder="Description (optional)"
                            className="w-full bg-transparent text-[18px] leading-snug text-neutral-400 placeholder:text-neutral-600 focus:text-neutral-200 focus:outline-none"
                          />
                        </div>

                        <button
                          type="button"
                          disabled={q.choiceCriteria.length <= MIN_CHOICE_OPTIONS}
                          onClick={() =>
                            onUpdateQuestion(q.uid, (prev) => ({
                              ...prev,
                              choiceCriteria: prev.choiceCriteria.filter(
                                (c) => c.uid !== opt.uid
                              ),
                            }))
                          }
                          aria-label={`Remove option ${optIdx + 1}`}
                          className="p-1 text-neutral-500 hover:text-white disabled:opacity-25 transition-colors shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={q.choiceCriteria.length >= MAX_CHOICE_OPTIONS}
                    onClick={() =>
                      onUpdateQuestion(q.uid, (prev) => ({
                        ...prev,
                        choiceCriteria: [
                          ...prev.choiceCriteria,
                          { uid: createUid(), optionId: '', description: '' },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#161616] border border-neutral-800 hover:border-neutral-600 px-3 py-1.5 text-[18px] font-medium text-neutral-200 disabled:opacity-35 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </button>
                </div>
              )}

              {/* SCORE ordered levels with internal vertical scroll */}
              {q.type === 'score' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[18px]">
                    <span className="font-medium text-neutral-200">Levels</span>
                    <span className="text-neutral-500">Lowest to highest</span>
                  </div>

                  <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                    {q.scoreCriteria.map((lvl, idx) => {
                      const isDragging = dragState?.qUid === q.uid && dragState.fromIdx === idx;
                      const isDropTarget =
                        dragOverIdx?.qUid === q.uid &&
                        dragOverIdx.idx === idx &&
                        dragState?.fromIdx !== idx;

                      return (
                        <div
                          key={lvl.uid}
                          draggable
                          onDragStart={() => setDragState({ qUid: q.uid, fromIdx: idx })}
                          onDragOver={(e) => {
                            if (dragState && dragState.qUid === q.uid) {
                              e.preventDefault();
                              if (dragOverIdx?.qUid !== q.uid || dragOverIdx.idx !== idx) {
                                setDragOverIdx({ qUid: q.uid, idx });
                              }
                            }
                          }}
                          onDrop={() => {
                            if (!dragState || dragState.qUid !== q.uid || dragState.fromIdx === idx) {
                              setDragState(null);
                              setDragOverIdx(null);
                              return;
                            }
                            const fromIdx = dragState.fromIdx;
                            onUpdateQuestion(q.uid, (prev) => {
                              const next = [...prev.scoreCriteria];
                              const [moved] = next.splice(fromIdx, 1);
                              next.splice(idx, 0, moved);
                              return { ...prev, scoreCriteria: next };
                            });
                            setDragState(null);
                            setDragOverIdx(null);
                          }}
                          onDragEnd={() => {
                            setDragState(null);
                            setDragOverIdx(null);
                          }}
                          className={`rounded-lg bg-[#161616] border px-2 py-2 flex items-start gap-2 transition-colors ${
                            isDropTarget
                              ? 'border-white/70 bg-[#1c1c1c]'
                              : 'border-neutral-800/90 focus-within:border-neutral-600'
                          } ${isDragging ? 'opacity-40' : 'opacity-100'}`}
                        >
                          <GripVertical className="w-4 h-4 mt-1 text-neutral-500 hover:text-neutral-300 cursor-grab active:cursor-grabbing shrink-0" />

                          <span className="mt-0.5 text-[18px] font-mono font-semibold text-neutral-400 tabular-nums shrink-0 w-5 text-center">
                            {idx}
                          </span>

                          <div className="flex-1 min-w-0 space-y-1">
                            <AutoGrowTextarea
                              minRows={1}
                              value={lvl.label}
                              onChange={(e) =>
                                onUpdateQuestion(q.uid, (prev) => ({
                                  ...prev,
                                  scoreCriteria: prev.scoreCriteria.map((s) =>
                                    s.uid === lvl.uid ? { ...s, label: e.target.value } : s
                                  ),
                                }))
                              }
                              placeholder="Level label"
                              className="w-full bg-transparent text-[18px] leading-snug font-medium text-white placeholder:text-neutral-500 focus:outline-none"
                            />
                            <AutoGrowTextarea
                              minRows={1}
                              value={lvl.description}
                              onChange={(e) =>
                                onUpdateQuestion(q.uid, (prev) => ({
                                  ...prev,
                                  scoreCriteria: prev.scoreCriteria.map((s) =>
                                    s.uid === lvl.uid ? { ...s, description: e.target.value } : s
                                  ),
                                }))
                              }
                              placeholder="Description (optional)"
                              className="w-full bg-transparent text-[18px] leading-snug text-neutral-400 placeholder:text-neutral-600 focus:text-neutral-200 focus:outline-none"
                            />
                          </div>

                          <button
                            type="button"
                            disabled={q.scoreCriteria.length <= MIN_SCORE_LEVELS}
                            onClick={() =>
                              onUpdateQuestion(q.uid, (prev) => ({
                                ...prev,
                                scoreCriteria: prev.scoreCriteria.filter((s) => s.uid !== lvl.uid),
                              }))
                            }
                            aria-label={`Remove level ${idx}`}
                            className="p-1 text-neutral-500 hover:text-white disabled:opacity-25 transition-colors shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={q.scoreCriteria.length >= maxScoreLevels}
                    onClick={() =>
                      onUpdateQuestion(q.uid, (prev) => ({
                        ...prev,
                        scoreCriteria: [
                          ...prev.scoreCriteria,
                          { uid: createUid(), label: '', description: '' },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#161616] border border-neutral-800 hover:border-neutral-600 px-3 py-1.5 text-[18px] font-medium text-neutral-200 disabled:opacity-35 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </button>
                </div>
              )}

              {cardError && (
                <p className="text-[18px] text-neutral-300 border-t border-neutral-800 pt-2">
                  {cardError}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Add decision bar */}
      <div className="px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] border-t border-neutral-800/90 shrink-0">
        <button
          type="button"
          onClick={handleAddAndScroll}
          disabled={questions.length >= maxQuestions}
          className="w-full flex items-center justify-between rounded-lg bg-[#161616] border border-neutral-800 hover:border-neutral-600 px-3 py-2 text-[18px] font-medium text-neutral-200 hover:text-white disabled:opacity-35 transition-colors"
        >
          <span>Add decision</span>
          <Plus className="w-5 h-5 text-neutral-400" />
        </button>
      </div>
    </aside>
  );
};
