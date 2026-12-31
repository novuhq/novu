import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { TrustedCompanies } from './trusted-companies';

const TESTIMONIAL_ASSETS = '/images/auth/testimonials';

// Vertical rhythm of the design's 982px panel: the gaps above, between and below the three blocks. They grow
// and shrink together so the blocks keep their spacing on shorter or taller windows.
const GAP_TOP = 'grow-[260]';
const GAP_TAGLINE_TO_QUOTES = 'grow-[94]';
const GAP_QUOTES_TO_BRANDS = 'grow-[232]';
const GAP_BOTTOM = 'grow-[72]';

function Gap({ className }: { className: string }) {
  return <div aria-hidden className={`min-h-4 basis-0 ${className}`} />;
}

type Testimonial = {
  id: string;
  quote: string;
  name: string;
  role: string;
  logo: { src: string; alt: string; className: string };
};

// Verbatim from the customer stories on novu.co/customers. Deriv comes second so it is the featured quote on first load, as on the design.
const TESTIMONIALS: Testimonial[] = [
  {
    id: 'unified',
    quote:
      'We used to build notifications ourselves, but that wasn’t our business. With Novu, we get scalability, flexibility, and insight.',
    name: 'Tin Nguyen',
    role: 'Lead Engineer at Unified',
    logo: { src: `${TESTIMONIAL_ASSETS}/unified-logo.svg`, alt: 'Unified', className: 'h-6 w-[91px]' },
  },
  {
    id: 'deriv',
    quote:
      'Implementing new notifications is centralized, secure, and straightforward. It helps us focus on our core business and ship fast.',
    name: 'Denis Safiullin',
    role: 'Deriv Backend Team Lead',
    logo: { src: `${TESTIMONIAL_ASSETS}/deriv-logo.svg`, alt: 'Deriv', className: 'h-[30px] w-[90.36px]' },
  },
  {
    id: 'ebury',
    quote:
      'What I really like is that Novu evolves fast. We needed a feature, and the same week you released it. That’s amazing.',
    name: 'Leandro Gomes',
    role: 'Engineering Manager at Ebury',
    logo: { src: `${TESTIMONIAL_ASSETS}/ebury-logo.svg`, alt: 'Ebury', className: 'h-5 w-[133px]' },
  },
  {
    id: 'veritext',
    quote:
      'We’re removing the need for stored procedures and triggers. Now we’re doing everything through code, and Novu is a big part of that.',
    name: 'Jared Millman',
    role: 'Software Engineer at Veritext',
    logo: { src: `${TESTIMONIAL_ASSETS}/veritext-logo.svg`, alt: 'Veritext', className: 'h-[30px] w-[101.25px]' },
  },
];

const INITIAL_INDEX = 1;
const ROTATE_EVERY_MS = 8000;
// The side quotes are the featured card at the design's 0.729 scale, centred 382.5px either side of it.
const PEEK_SCALE = 0.729;
const PEEK_OFFSET = 382.5;
const FEATURED_SHADOW = '0px 0px 3.645px 0px rgba(0, 0, 0, 0.02), 0px 11.664px 23.328px 0px rgba(0, 0, 0, 0.05)';
const PEEK_SHADOW = '0px 0px 0px 0px rgba(0, 0, 0, 0), 0px 1.458px 2.916px 0px rgba(0, 0, 0, 0.02)';
const SLIDE_TRANSITION = { duration: 0.6, ease: [0.32, 0.72, 0, 1] } as const;

type Direction = 1 | -1;

// Positions run on past either end of the list, so the row keeps moving the same way when it loops.
function getTestimonialIndex(position: number) {
  const count = TESTIMONIALS.length;

  return ((position % count) + count) % count;
}

// The slot is where a quote sits relative to the featured one: 0 is featured, -1 and 1 peek in at the sides, and 2 or
// -2 are off the row, where quotes enter from and leave to.
function getSlotStyle(slot: number) {
  const isFeatured = slot === 0;

  return {
    x: slot * PEEK_OFFSET,
    scale: isFeatured ? 1 : PEEK_SCALE,
    opacity: Math.abs(slot) > 1 ? 0 : 1,
    boxShadow: isFeatured ? FEATURED_SHADOW : PEEK_SHADOW,
  };
}

const CARD_VARIANTS = {
  enter: ({ direction }: { direction: Direction }) => getSlotStyle(2 * direction),
  rest: ({ slot }: { slot: number }) => getSlotStyle(slot),
  exit: ({ direction }: { direction: Direction }) => getSlotStyle(-2 * direction),
};

function TestimonialCard({
  testimonial,
  slot,
  direction,
  reduceMotion,
}: {
  testimonial: Testimonial;
  slot: number;
  direction: Direction;
  reduceMotion: boolean;
}) {
  const isFeatured = slot === 0;
  const transition = reduceMotion ? { duration: 0 } : SLIDE_TRANSITION;

  return (
    <motion.figure
      aria-hidden={!isFeatured}
      custom={{ slot, direction }}
      variants={CARD_VARIANTS}
      initial="enter"
      animate="rest"
      exit="exit"
      transition={transition}
      style={{ zIndex: isFeatured ? 1 : 0 }}
      className="border-base bg-base absolute -left-[200px] -top-[101px] h-[202px] w-[400px] overflow-hidden rounded-xl border"
    >
      <img
        src={`${TESTIMONIAL_ASSETS}/quote-mark.svg`}
        alt=""
        className="pointer-events-none absolute left-[11px] top-[9px] h-8 w-[28.5px]"
      />
      {/* Only the content fades on the side quotes; the card stays opaque over the grid. */}
      <motion.div
        animate={{ opacity: isFeatured ? 1 : 0.5 }}
        transition={transition}
        className="flex h-full flex-col justify-between"
      >
        <blockquote className="text-label-large-plus p-5 text-fg-base">{testimonial.quote}</blockquote>
        <figcaption className="flex items-end justify-between px-5 pb-5 pt-3">
          <div className="flex flex-col gap-[1.5px]">
            <span className="text-label-xsmall-plus text-fg-base">{testimonial.name}</span>
            <span className="text-[10px] leading-3.5 font-medium text-neutral-500">{testimonial.role}</span>
          </div>
          <img src={testimonial.logo.src} alt={testimonial.logo.alt} className={testimonial.logo.className} />
        </figcaption>
      </motion.div>
    </motion.figure>
  );
}

// Lies over a side quote and brings it to the middle. The quotes change places on every move, so the button is not part
// of them: it stays where it is and keeps the keyboard focus.
function SideQuoteButton({ step, onMove }: { step: Direction; onMove: (step: Direction) => void }) {
  return (
    <button
      type="button"
      aria-label={step === 1 ? 'Next quote' : 'Previous quote'}
      onClick={() => onMove(step)}
      style={{ transform: `translate(-50%, -50%) translateX(${step * PEEK_OFFSET}px) scale(${PEEK_SCALE})` }}
      className="focus-visible:ring-neutral-950 absolute z-[2] h-[202px] w-[400px] cursor-pointer rounded-xl outline-hidden focus-visible:ring-2 focus-visible:ring-inset"
    />
  );
}

function TestimonialCarousel() {
  const [{ position, direction }, setSlide] = useState<{ position: number; direction: Direction }>({
    position: INITIAL_INDEX,
    direction: 1,
  });
  const [isHovered, setIsHovered] = useState(false);
  const [hasKeyboardFocus, setHasKeyboardFocus] = useState(false);
  const reduceMotion = useReducedMotion() ?? false;
  const isPaused = isHovered || hasKeyboardFocus;
  const featured = TESTIMONIALS[getTestimonialIndex(position)];

  const move = (step: Direction) => {
    setSlide((current) => ({ position: current.position + step, direction: step }));
  };

  useEffect(() => {
    if (isPaused || reduceMotion) return;

    const interval = window.setInterval(() => {
      setSlide((current) => ({ position: current.position + 1, direction: 1 }));
    }, ROTATE_EVERY_MS);

    return () => window.clearInterval(interval);
  }, [isPaused, reduceMotion]);

  return (
    <section
      aria-label="What our customers say"
      className="relative h-[202px] w-full shrink-0"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      // A mouse click focuses the button too, and must not keep the row frozen once the mouse is gone.
      onFocus={(event) => setHasKeyboardFocus(event.target.matches(':focus-visible'))}
      onBlur={() => setHasKeyboardFocus(false)}
    >
      {/* Clipped at the panel's notch (41px past its edge) and drawn over it, so the right quote stops at the line.
          `clip`, not `hidden`: focusing a half-hidden button would scroll a hidden box. */}
      <div className="absolute -inset-y-10 -right-[41px] left-0 z-10 overflow-clip">
        <div className="absolute left-[calc(50%-20.5px)] top-1/2">
          <AnimatePresence initial={false} custom={{ direction }}>
            {[-1, 0, 1].map((slot) => (
              <TestimonialCard
                key={position + slot}
                testimonial={TESTIMONIALS[getTestimonialIndex(position + slot)]}
                slot={slot}
                direction={direction}
                reduceMotion={reduceMotion}
              />
            ))}
          </AnimatePresence>
          <SideQuoteButton step={-1} onMove={move} />
          <SideQuoteButton step={1} onMove={move} />
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {hasKeyboardFocus && `${featured.quote} ${featured.name}, ${featured.role}`}
      </p>
    </section>
  );
}

/** The left panel of the create organization page: the tagline, customer quotes and logos. */
export function OrganizationStory() {
  return (
    <div className="relative hidden w-full flex-col items-center self-stretch md:flex md:min-h-[640px] [font-feature-settings:'cv09'_1,'ss11'_1,'calt'_0,'liga'_0]">
      <Gap className={GAP_TOP} />
      <p className="text-fg-subtle text-center text-[10px] font-normal uppercase leading-[18px] tracking-[1.4px]">
        The notification infra behind
        <br />
        1,000,000 notifications sent every day
      </p>
      <Gap className={GAP_TAGLINE_TO_QUOTES} />
      <TestimonialCarousel />
      <Gap className={GAP_QUOTES_TO_BRANDS} />
      <TrustedCompanies label="TRUSTED BY TEAMS AT" />
      <Gap className={GAP_BOTTOM} />
    </div>
  );
}
