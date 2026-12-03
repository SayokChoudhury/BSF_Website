"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, HelpCircle, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PublicFaqCategoryGroupView } from "@/types/api";

interface FaqAccordionClientProps {
  groups: PublicFaqCategoryGroupView[];
}

export function FaqAccordionClient({ groups }: FaqAccordionClientProps) {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [openIds, setOpenIds] = React.useState<Set<string>>(() => {
    const firstFaq = groups[0]?.faqs[0];
    return firstFaq ? new Set([firstFaq.id]) : new Set();
  });

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredGroups = React.useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups
      .map((group) => ({
        ...group,
        faqs: group.faqs.filter(
          (faq) =>
            faq.question.toLowerCase().includes(normalizedQuery) ||
            faq.answer.toLowerCase().includes(normalizedQuery) ||
            group.name.toLowerCase().includes(normalizedQuery),
        ),
      }))
      .filter((group) => group.faqs.length > 0);
  }, [groups, normalizedQuery]);

  const allVisibleIds = React.useMemo(
    () => filteredGroups.flatMap((group) => group.faqs.map((faq) => faq.id)),
    [filteredGroups],
  );

  function toggleItem(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function expandAll() {
    setOpenIds(new Set(allVisibleIds));
  }

  function collapseAll() {
    setOpenIds(new Set());
  }

  return (
    <div className="space-y-8">
      {/* Search & Controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#D8E3E1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <label htmlFor="faq-search-input" className="sr-only">
            Search frequently asked questions
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#4A5D5B]"
            aria-hidden="true"
          />
          <input
            id="faq-search-input"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search questions (e.g., admission, family, counselling)..."
            className="h-11 w-full rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] pr-10 pl-10 text-sm text-[#1A2423] placeholder:text-[#4A5D5B] focus:border-[#1E5F5B] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#1E5F5B]/15"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear FAQ search"
              className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#4A5D5B] hover:bg-[#EEF4F3] hover:text-[#1A2423]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {allVisibleIds.length > 0 ? (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={expandAll}
              className="inline-flex min-h-10 items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-3.5 py-1.5 text-xs font-semibold text-[#144542] hover:bg-[#EEF4F3]"
            >
              Expand All
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="inline-flex min-h-10 items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-3.5 py-1.5 text-xs font-semibold text-[#144542] hover:bg-[#EEF4F3]"
            >
              Collapse All
            </button>
          </div>
        ) : null}
      </div>

      {/* Categorised Accordions */}
      {filteredGroups.length === 0 ? (
        <div className="rounded-xl border border-[#D8E3E1] bg-white p-10 text-center">
          <HelpCircle
            className="mx-auto h-10 w-10 text-[#1E5F5B]/50"
            aria-hidden="true"
          />
          <p className="mt-3 text-base font-medium text-[#1A2423]">
            {normalizedQuery
              ? `No questions match "${searchQuery}".`
              : "Frequently asked questions will appear here once published in the Admin Portal."}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            {normalizedQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="inline-flex min-h-11 items-center rounded-lg border border-[#D8E3E1] bg-[#F8FAF9] px-4 py-2 text-sm font-semibold text-[#144542] hover:bg-[#EEF4F3]"
              >
                Clear Search
              </button>
            ) : null}
            <Link
              href="/enquire"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#1E5F5B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#2A7B76]"
            >
              <span>Ask Us Directly</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {filteredGroups.map((group) => (
            <section
              key={group.id}
              aria-labelledby={`faq-cat-${group.id}`}
              className="space-y-4"
            >
              <h2
                id={`faq-cat-${group.id}`}
                className="font-[family-name:var(--font-plus-jakarta)] text-xl font-bold text-[#1A2423]"
              >
                {group.name}
              </h2>

              <div className="divide-y divide-[#D8E3E1] overflow-hidden rounded-xl border border-[#D8E3E1] bg-white">
                {group.faqs.map((faq) => {
                  const isOpen = normalizedQuery
                    ? true
                    : openIds.has(faq.id);
                  const buttonId = `faq-btn-${faq.id}`;
                  const panelId = `faq-panel-${faq.id}`;

                  return (
                    <div key={faq.id}>
                      <h3>
                        <button
                          id={buttonId}
                          type="button"
                          aria-expanded={isOpen}
                          aria-controls={panelId}
                          onClick={() => toggleItem(faq.id)}
                          className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-[#F8FAF9] sm:px-6"
                        >
                          <span className="font-[family-name:var(--font-plus-jakarta)] text-base font-semibold text-[#1A2423]">
                            {faq.question}
                          </span>
                          <ChevronDown
                            className={cn(
                              "h-5 w-5 shrink-0 text-[#1E5F5B] transition-transform duration-150",
                              isOpen && "rotate-180",
                            )}
                            aria-hidden="true"
                          />
                        </button>
                      </h3>

                      <div
                        id={panelId}
                        role="region"
                        aria-labelledby={buttonId}
                        hidden={!isOpen}
                        className="border-t border-[#F1F5F9] bg-[#F8FAF9]/60 px-5 py-4 text-sm leading-relaxed text-[#4A5D5B] sm:px-6"
                      >
                        <p className="max-w-[70ch] whitespace-pre-line">
                          {faq.answer}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
