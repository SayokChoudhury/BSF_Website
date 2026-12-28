"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface ContentCarouselProps {
  label: string;
  children: React.ReactNode;
  itemClassName?: string;
  className?: string;
}

/** A keyboard-friendly, manually controlled carousel with native touch scrolling. */
export function ContentCarousel({
  label,
  children,
  itemClassName = "w-[84%] sm:w-[calc((100%-1.5rem)/2)] lg:w-[calc((100%-3rem)/3)]",
  className,
}: ContentCarouselProps) {
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const slides = React.Children.toArray(children);
  const [scrollState, setScrollState] = React.useState({
    canGoBack: false,
    canGoForward: false,
    current: 0,
  });

  const updateScrollState = React.useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const firstSlide = viewport.firstElementChild as HTMLElement | null;
    const computedStyle = getComputedStyle(viewport);
    const gap = Number.parseFloat(computedStyle.columnGap || "0") || 0;
    const slideWidth = firstSlide?.getBoundingClientRect().width ?? 0;
    const step = (slideWidth || viewport.clientWidth) + gap;
    const current = step > 0 ? Math.round(viewport.scrollLeft / step) : 0;

    setScrollState({
      canGoBack: viewport.scrollLeft > 2,
      canGoForward: viewport.scrollLeft < maxScroll - 2,
      current: Math.min(Math.max(current, 0), Math.max(slides.length - 1, 0)),
    });
  }, [slides.length]);

  React.useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    updateScrollState();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(updateScrollState);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [updateScrollState]);

  function move(direction: -1 | 1) {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const firstSlide = viewport.firstElementChild as HTMLElement | null;
    const computedStyle = getComputedStyle(viewport);
    const gap = Number.parseFloat(computedStyle.columnGap || "0") || 0;
    const slideWidth = firstSlide?.getBoundingClientRect().width ?? 0;
    const step = (slideWidth || viewport.clientWidth) + gap;
    const reduceMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    viewport.scrollBy({
      left: direction * step,
      behavior: reduceMotion ? "instant" : "smooth",
    });
  }

  if (slides.length === 0) return null;

  return (
    <section
      aria-label={label}
      aria-roledescription="carousel"
      className={className}
      data-testid="content-carousel"
    >
      {slides.length > 1 ? (
        <div className="mb-3 flex items-center justify-end gap-2">
          <span className="sr-only" aria-live="polite" aria-atomic="true">
            {`${label}: item ${scrollState.current + 1} of ${slides.length}`}
          </span>
          <button
            type="button"
            aria-label={`Previous ${label} item`}
            disabled={!scrollState.canGoBack}
            onClick={() => move(-1)}
            className="inline-flex size-10 items-center justify-center rounded-full border border-[#C7D8D5] bg-white text-[#1E5F5B] shadow-sm transition hover:bg-[#EEF4F3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E5F5B] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`Next ${label} item`}
            disabled={!scrollState.canGoForward}
            onClick={() => move(1)}
            className="inline-flex size-10 items-center justify-center rounded-full border border-[#C7D8D5] bg-white text-[#1E5F5B] shadow-sm transition hover:bg-[#EEF4F3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E5F5B] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="size-5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <div
        ref={viewportRef}
        role="group"
        aria-label={`${label} items`}
        className="flex snap-x snap-mandatory gap-6 overflow-x-auto overscroll-x-contain scroll-smooth pb-2 [scrollbar-width:thin] [scrollbar-color:#B9CECA_transparent] motion-reduce:scroll-auto"
        onScroll={updateScrollState}
      >
        {slides.map((slide, index) => (
          <div
            key={React.isValidElement(slide) && slide.key ? slide.key : index}
            role="group"
            aria-roledescription="slide"
            aria-label={`${index + 1} of ${slides.length}`}
            className={`shrink-0 snap-start ${itemClassName}`}
          >
            {slide}
          </div>
        ))}
      </div>
    </section>
  );
}
