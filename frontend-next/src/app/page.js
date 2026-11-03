"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { AnimatePresence, motion, useMotionValueEvent, useScroll } from "framer-motion";
import {
  ArrowRight, ArrowUpRight, AudioLines, Check, Languages, Menu, Minus, PhoneCall,
  Play, Plus, ShieldCheck, X, Zap,
} from "lucide-react";
import { gsap, ScrollTrigger, SplitText, useGSAP, FULL_MOTION_QUERY, REDUCED_MOTION_QUERY } from "@/lib/gsap";
import { Badge, BrandMark, Button, ButtonLink, Waveform, EASE_OUT, SPRING } from "@/components/ui";
import RequestAgentModal from "@/components/RequestAgentModal";
import { domainIcon } from "@/lib/domains";
import { cx } from "@/lib/cx";
import styles from "./landing.module.css";

/* ─────────────────────────────────────────
   CONTENT
───────────────────────────────────────── */
const NAV_LINKS = [
  { href: "#platform", label: "Platform" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#use-cases", label: "Use cases" },
  { href: "#faq", label: "FAQ" },
];

const MARQUEE = [
  { text: "English", serif: true },
  { text: "Real estate" },
  { text: "हिन्दी", serif: true },
  { text: "Insurance" },
  { text: "Hinglish", serif: true },
  { text: "Finance" },
  { text: "मराठी", serif: true },
  { text: "Education" },
  { text: "Barge-in ready", serif: true },
  { text: "Healthcare" },
  { text: "Recruitment" },
];

const STEPS = [
  {
    num: "01",
    title: "Define the objective",
    desc: "Set the goal for your agent—whether it's booking appointments, qualifying leads, or answering support questions.",
    tags: ["Lead qualification", "Appointments", "Support"],
  },
  {
    num: "02",
    title: "Connect your tools",
    desc: "Integrate with your CRM, calendar, and internal databases so the agent can take real actions during the call.",
    tags: ["CRM", "Calendar", "Telephony"],
  },
  {
    num: "03",
    title: "Deploy and monitor",
    desc: "Launch your campaign and monitor real-time transcripts, analytics, and conversion rates directly from the dashboard.",
    tags: ["Live transcripts", "Analytics", "Recordings"],
  },
];

const USE_CASES = [
  {
    id: "real_estate_sales",
    label: "Real estate",
    agent: "Neha",
    language: "English · Hinglish · Marathi",
    summary: "Qualifies property enquiries, uncovers budget, location and timeline, and books site visits — without ever sounding like a form.",
    fields: ["Budget", "Location", "Property type", "Timeline", "Site visit"],
    conversation: [
      ["agent", "Hi! Thanks for reaching out — I'm Neha from the advisory team. What kind of home are you looking for?"],
      ["user", "Something like a 2 BHK in Whitefield, around 80 to 90 lakh."],
      ["agent", "That area has some lovely options right now. Is this something you'd like to move on soon, or are you still exploring?"],
    ],
  },
  {
    id: "finance",
    label: "Finance",
    agent: "Arjun",
    language: "English",
    summary: "Understands loan, card or investment interest, captures broad eligibility, and hands warm leads to an authorised advisor — never promising approvals.",
    fields: ["Product interest", "Income range", "Loan amount", "Timeline"],
    conversation: [
      ["agent", "Hello, this is Arjun from the advisory desk. Were you looking into a personal loan, a business loan or a card?"],
      ["user", "A business loan — maybe 15 lakh for new equipment."],
      ["agent", "Got it. Roughly when would you like to decide? I can set up a callback with an authorised advisor."],
    ],
  },
  {
    id: "insurance",
    label: "Insurance",
    agent: "Ananya",
    language: "English",
    summary: "Runs renewal and comparison calls, confirms coverage needs and urgency, and routes follow-ups over WhatsApp or a callback.",
    fields: ["Policy type", "Renewal date", "Coverage need", "Callback"],
    conversation: [
      ["agent", "Hi, I'm Ananya. I'm calling about your health policy that renews this month — is now a good time?"],
      ["user", "Yes, but I want to add my parents this year."],
      ["agent", "Of course. Should I share family plan options on WhatsApp, or would a quick callback be easier?"],
    ],
  },
  {
    id: "education",
    label: "Education",
    agent: "Priya",
    language: "Hindi · English",
    summary: "Counsels students and parents on courses, level and city preferences, then books a counsellor callback in the language they're comfortable with.",
    fields: ["Course interest", "Education level", "City", "Budget"],
    conversation: [
      ["agent", "Namaste! Main Priya bol rahi hoon. Aap kaunsa course explore kar rahe hain?"],
      ["user", "MBA ke liye dekh raha hoon, Pune mein."],
      ["agent", "Bahut accha. Kya main ek counsellor ke saath aapki callback schedule kar doon?"],
    ],
  },
  {
    id: "recruitment",
    label: "Recruitment",
    agent: "Sarah",
    language: "English",
    summary: "Screens candidates on experience, current role, salary expectations and notice period, then lines up the next round.",
    fields: ["Experience", "Current role", "Expected salary", "Notice period"],
    conversation: [
      ["agent", "Hi, this is Sarah from the recruitment team. Do you have a few minutes to talk about the role you applied for?"],
      ["user", "Sure — I have five years in inside sales."],
      ["agent", "Great. What's your current notice period, and when could you take the next round?"],
    ],
  },
  {
    id: "healthcare",
    label: "Healthcare",
    agent: "Maya",
    language: "English",
    summary: "Books appointments and follows up with patients politely and consistently, capturing symptoms and preferred times for the front desk.",
    fields: ["Symptom", "Preferred time", "Doctor"],
    conversation: [
      ["agent", "Hello, I'm Maya calling from the clinic. I can help you book an appointment — what's been bothering you?"],
      ["user", "Mild fever since yesterday."],
      ["agent", "I'm sorry to hear that. Would tomorrow morning with the general physician work for you?"],
    ],
  },
];

const FAQS = [
  {
    q: "Which languages can the agents speak?",
    a: "English, Hindi, Hinglish and Marathi out of the box, using native Indian voices from Sarvam Bulbul, Smallest AI Lightning, Cartesia and Microsoft neural TTS. Agents mirror the caller — if someone switches to Hindi mid-call, the agent follows.",
  },
  {
    q: "How fast do agents respond?",
    a: "The streaming pipeline is built for sub-600ms responses, and the turn-taking model handles interruptions and barge-ins, so callers can cut in naturally instead of waiting for a monologue to end.",
  },
  {
    q: "Can I try it before connecting a phone number?",
    a: "Yes. Every agent can be tested from the browser with a live demo call or the Talk Live sandbox — no telephony setup needed. When you're ready, connect a number and launch an outbound campaign.",
  },
  {
    q: "Which telephony providers are supported?",
    a: "Twilio, Exotel, Vobiz and Knowlarity, plus a browser simulator for testing. Numbers are scoped per client and can be routed to a specific agent.",
  },
  {
    q: "How does an agent learn about my business?",
    a: "Paste your website URL and Website Intelligence extracts your services, FAQs and likely objections, then drafts a call script and flow. Drafts are reviewed before anything goes live — nothing is auto-published.",
  },
  {
    q: "Where does call data go?",
    a: "Outcomes, extracted fields, transcripts and recordings land in your workspace dashboard. Data is isolated per tenant and recordings are served through access-controlled links.",
  },
];

/* ─────────────────────────────────────────
   NAVBAR
───────────────────────────────────────── */
function Navbar({ onRequestDemo }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const { scrollY } = useScroll();
  useMotionValueEvent(scrollY, "change", (latest) => setScrolled(latest > 24));

  return (
    <div className={styles.navWrap}>
      <motion.nav
        className={cx(styles.nav, scrolled && styles.navScrolled)}
        initial={{ y: -24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.7, ease: EASE_OUT, delay: 0.1 }}
        aria-label="Main"
      >
        <Link href="/" className={styles.brand} aria-label="Cosmic Chameleon home">
          <BrandMark size={32} />
          <span style={{ color: "var(--ink-950)", fontWeight: 600 }}>
            Cosmic <span>Chameleon</span>
          </span>
        </Link>

        <div className={styles.navLinks}>
          {NAV_LINKS.map((link) => (
            <a key={link.href} href={link.href} className={styles.navLink}>{link.label}</a>
          ))}
        </div>

        <div className={styles.navActions}>
          <ButtonLink href="/login" variant="ghost" size="sm" className={styles.navSignIn}>Sign in</ButtonLink>
          <Button size="sm" className={styles.navDemo} onClick={onRequestDemo} iconRight={<ArrowUpRight size={14} />}>
            Request demo
          </Button>
          <button
            type="button"
            className={cx("cc-icon-btn", styles.menuButton)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </motion.nav>

      <AnimatePresence>
        {open && (
          <motion.div
            className={styles.mobileMenu}
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: EASE_OUT }}
          >
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} onClick={() => setOpen(false)}>
                {link.label} <ArrowRight size={16} className="cc-faint" />
              </a>
            ))}
            <Link href="/login" onClick={() => setOpen(false)}>
              Sign in <ArrowRight size={16} className="cc-faint" />
            </Link>
            <button
              type="button"
              className={styles.mobileLink}
              onClick={() => {
                setOpen(false);
                onRequestDemo();
              }}
            >
              Request a demo <ArrowUpRight size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─────────────────────────────────────────
   HERO + STATS
───────────────────────────────────────── */
function Hero() {
  return (
    <section className={styles.hero} data-hero>
      <div className={styles.container}>
        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <div className={styles.heroEyebrow} data-hero-eyebrow>
              <span className="cc-eyebrow">AI voice agents for Indian businesses</span>
            </div>
            <h1 className={styles.heroTitle} data-hero-title>
              Build AI voice agents that <em>sound</em> human.
            </h1>
            <p className={styles.heroLead} data-hero-fade>
              Deploy next-generation voice agents that handle real conversations — appointments, sales,
              support — with sub-600ms response times and flawless barge-in handling.
            </p>
            <div className={styles.heroCtas} data-hero-fade>
              <ButtonLink href="/demo" size="lg" iconRight={<ArrowUpRight size={16} />}>
                Try live demo
              </ButtonLink>
              <a href="#how-it-works" className="cc-btn cc-btn--secondary cc-btn--lg">
                <Play size={14} fill="currentColor" /> See how it works
              </a>
            </div>
            <div className={styles.heroNote} data-hero-fade>
              <span><Check size={15} /> No phone number needed to try</span>
              <span><Check size={15} /> English · Hindi · Hinglish · Marathi</span>
              <span><Check size={15} /> Live transcripts</span>
            </div>
          </div>

          <div className={styles.heroArt}>
            <div className={styles.plate}>
              <div className={styles.plateInner} data-plate>
                <Image
                  src="/images/hero_etching.png"
                  alt="Vintage etching of a human profile with a neural circuit network inside the head"
                  data-plate-img
                  fill
                  sizes="(max-width: 991px) 92vw, 520px"
                  loading="eager"
                  fetchPriority="high"
                />
              </div>
              <div className={styles.plateCaption}>
                <span>Fig. 01 — The listening network</span>
                <span>Plate I</span>
              </div>
            </div>

            <div className={cx(styles.floatCard, styles.latencyChip)} data-float-card data-bob>
              <span className={styles.latencyIcon}><Zap size={16} /></span>
              <span>
                <strong className="d-block">&lt;600ms</strong>
                <span className="cc-muted" style={{ fontSize: 12 }}>avg. response</span>
              </span>
            </div>

            <div className={cx(styles.floatCard, styles.callCard)} data-float-card data-bob>
              <div className={styles.callCardTop}>
                <span className={styles.callCardLabel}><span className="cc-dot cc-dot--live" /> Live call</span>
                <span className={styles.callCardLabel}>EN · HI</span>
              </div>
              <div className={styles.callCardName}>Neha · Real estate</div>
              <div className={styles.callCardLine}>
                “That area has some lovely options right now — are you working with a budget in mind?”
              </div>
              <div className={styles.callCardWave}><Waveform active bars={26} /></div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function StatsBar() {
  return (
    <section className={styles.stats}>
      <div className={styles.container}>
        <div className={styles.statsGrid}>
          <p className={styles.statsLead} data-reveal>
            Trusted by fast-growing startups and enterprises to automate thousands of phone calls daily without sacrificing quality.
          </p>
          <div className={styles.statsNumbers}>
            <div data-reveal>
              <div className={styles.statLabel}>Calls handled</div>
              <div className={styles.statValue} data-count="2.4" data-decimals="1" data-suffix="M+">2.4M+</div>
            </div>
            <div data-reveal>
              <div className={styles.statLabel}>Avg latency</div>
              <div className={styles.statValue} data-count="600" data-prefix="<" data-suffix="ms">&lt;600ms</div>
            </div>
            <div data-reveal>
              <div className={styles.statLabel}>Uptime</div>
              <div className={styles.statValue} data-count="99.99" data-decimals="2" data-suffix="%">99.99%</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Marquee() {
  const group = (copy) => (
    <div className={styles.marqueeGroup} aria-hidden={copy === 1 || undefined}>
      {MARQUEE.map((item) => (
        <span key={`${copy}-${item.text}`} className={styles.marqueeItem}>
          {item.serif ? <em>{item.text}</em> : item.text}
          <span className={styles.marqueeStar} aria-hidden="true">✦</span>
        </span>
      ))}
    </div>
  );
  return (
    <section className={styles.marquee} aria-label="Languages and industries">
      <div className={styles.marqueeTrack} data-marquee-track>
        {group(0)}
        {group(1)}
      </div>
    </section>
  );
}

/* ─────────────────────────────────────────
   HOW IT WORKS
───────────────────────────────────────── */
function Process({ onRequestDemo }) {
  return (
    <section id="how-it-works" className={styles.section} style={{ scrollMarginTop: 96 }}>
      <div className={styles.container}>
        <div className={styles.processGrid}>
          <div className={styles.processAside}>
            <span className="cc-eyebrow">How we work</span>
            <h2 className={styles.sectionTitle} data-split>
              Launch your AI workforce in <em>three</em> simple steps.
            </h2>
            <p data-reveal>
              From the first prompt to a live campaign, every step stays in one dashboard — and nothing reaches
              your customers until you have reviewed it.
            </p>
            <div data-reveal>
              <Button variant="secondary" onClick={onRequestDemo} iconRight={<ArrowUpRight size={14} />}>
                Talk to our team
              </Button>
            </div>
          </div>

          <div className={styles.processList} data-process>
            <div className={styles.processRail} aria-hidden="true">
              <div className={styles.processRailFill} data-rail-fill />
            </div>
            {STEPS.map((step) => (
              <article key={step.num} className={styles.processStep} data-step data-reveal>
                <span className={styles.processMarker} aria-hidden="true">{step.num}</span>
                <h3>{step.title}</h3>
                <p>{step.desc}</p>
                <div className={styles.processTags}>
                  {step.tags.map((tag) => <Badge key={tag} tone="paper">{tag}</Badge>)}
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─────────────────────────────────────────
   CAPABILITIES (bento)
───────────────────────────────────────── */
function Features() {
  return (
    <section id="platform" className={styles.section} style={{ scrollMarginTop: 96 }}>
      <div className={styles.container}>
        <div className={styles.sectionHead}>
          <div>
            <span className="cc-eyebrow">Core platform capabilities</span>
            <h2 className={styles.sectionTitle} data-split>
              Every component engineered for <em>naturalness</em> at scale.
            </h2>
          </div>
          <p className={styles.sectionLead} data-reveal>
            Streaming speech, reasoning and voice in one pipeline — tuned so callers forget they are talking to software.
          </p>
        </div>

        <div className={styles.bento}>
          <article className={cx(styles.card, styles.cardInk, styles.cardWide)} data-reveal>
            <div className={styles.cardLabel}><span>Fig. 01 — Speed</span><span>Speed</span></div>
            <div className={styles.cardIcon}><Zap size={22} /></div>
            <h3>Sub-600ms latency</h3>
            <p>Proprietary streaming pipeline eliminates awkward silences. Conversations feel instant.</p>
            <div className={styles.latencyBars} data-latency>
              {[
                { label: "Speech → text", width: "34%" },
                { label: "Reasoning", width: "62%" },
                { label: "Text → voice", width: "100%", live: true },
              ].map((row) => (
                <div key={row.label} className={styles.latencyRow}>
                  <span>{row.label}</span>
                  <div className={styles.latencyTrack}>
                    <div
                      className={cx(styles.latencyFill, row.live && styles.latencyFillLive)}
                      style={{ width: row.width }}
                      data-latency-fill
                    />
                  </div>
                  <span className={styles.latencyValue}>{row.live ? "<600ms" : "streaming"}</span>
                </div>
              ))}
            </div>
          </article>

          <article className={cx(styles.card, styles.cardWhite)} data-reveal>
            <div className={styles.cardLabel}><span>Fig. 02</span><span>Actions</span></div>
            <div className={styles.cardIcon}><PhoneCall size={22} /></div>
            <h3>Real-time calling</h3>
            <p>Agents book, look up, and update records mid-sentence.</p>
          </article>

          <article className={styles.card} data-reveal>
            <div className={styles.cardLabel}><span>Fig. 03</span><span>NLP</span></div>
            <div className={styles.cardIcon}><AudioLines size={22} /></div>
            <h3>Turn-taking model</h3>
            <p>Our VAD handles interruptions and barge-ins naturally.</p>
            <div className={styles.cardFoot} style={{ color: "var(--ink-700)" }}>
              <Waveform active bars={22} />
            </div>
          </article>

          <article className={cx(styles.card, styles.cardWhite, styles.cardWide)} data-reveal>
            <div className={styles.cardLabel}><span>Fig. 04</span><span>Compliance</span></div>
            <div className={styles.cardIcon}><ShieldCheck size={22} /></div>
            <h3>Enterprise security</h3>
            <p>SOC2 Type II, HIPAA-ready, GDPR compliant. Tenant-isolated data and access-controlled recordings.</p>
            <div className={cx(styles.cardFoot, styles.complianceRow)}>
              {["SOC2 Type II", "HIPAA-ready", "GDPR", "Tenant isolation"].map((item) => (
                <Badge key={item} tone="outline" size="lg"><Check size={12} /> {item}</Badge>
              ))}
            </div>
          </article>

          <article className={cx(styles.card, styles.cardWide)} data-reveal>
            <div className={styles.cardLabel}><span>Fig. 05</span><span>Voices</span></div>
            <div className={styles.cardIcon}><Languages size={22} /></div>
            <h3>Speaks your customer&apos;s language</h3>
            <p>
              Agents mirror the caller — English, Hindi, Hinglish or Marathi — with native Indian voices from
              Sarvam Bulbul, Smallest AI, Cartesia and Microsoft neural TTS.
            </p>
            <div className={cx(styles.cardFoot, styles.voiceRow)}>
              {["English", "हिन्दी", "Hinglish", "मराठी"].map((item) => (
                <Badge key={item} tone="neutral" size="lg">{item}</Badge>
              ))}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ─────────────────────────────────────────
   USE CASES (interactive option box)
───────────────────────────────────────── */
function UseCases({ active, onChange }) {
  const current = USE_CASES.find((item) => item.id === active) || USE_CASES[0];

  return (
    <section id="use-cases" className={styles.section} style={{ scrollMarginTop: 96 }}>
      <div className={styles.container}>
        <div className={styles.sectionHead}>
          <div>
            <span className="cc-eyebrow">Use cases</span>
            <h2 className={styles.sectionTitle} data-split>
              One platform, <em>every</em> kind of call.
            </h2>
          </div>
          <p className={styles.sectionLead} data-reveal>
            Pick an industry to hear how its agent opens a conversation and which details it captures for your team.
          </p>
        </div>

        <div className={styles.useGrid}>
          <div className={styles.useList} role="tablist" aria-label="Industries" data-reveal>
            {USE_CASES.map((item) => {
              const selected = item.id === current.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="use-case-panel"
                  className={cx(styles.useOption, selected && styles.useOptionActive)}
                  onClick={() => onChange(item.id)}
                >
                  {selected && <motion.span layoutId="use-case-bg" className={styles.useOptionBg} transition={SPRING} />}
                  <span className={styles.useOptionIcon}>{domainIcon(item.id, 20)}</span>
                  <span>
                    <span className={styles.useOptionTitle}>{item.label}</span>
                    <span className={styles.useOptionMeta}>Agent {item.agent} · {item.language}</span>
                  </span>
                  <ArrowRight size={16} className={styles.useOptionArrow} aria-hidden="true" />
                </button>
              );
            })}
          </div>

          <div className={styles.usePanel} id="use-case-panel" role="tabpanel" data-reveal>
            <AnimatePresence mode="wait">
              <motion.div
                key={current.id}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.35, ease: EASE_OUT }}
                className="d-flex flex-column h-100"
              >
                <div className={styles.useHead}>
                  <div className={styles.useAgent}>
                    <span className="cc-avatar cc-avatar--lg cc-avatar--ink">{current.agent.slice(0, 1)}</span>
                    <div>
                      <div className={styles.useAgentName}>{current.agent}</div>
                      <div className="cc-label">{current.label} agent</div>
                    </div>
                  </div>
                  <Badge tone="live" dot>Sample conversation</Badge>
                </div>

                <p className={styles.useSummary}>{current.summary}</p>

                <motion.div
                  className={styles.useConversation}
                  initial="hidden"
                  animate="show"
                  variants={{ hidden: {}, show: { transition: { staggerChildren: 0.35, delayChildren: 0.15 } } }}
                >
                  {current.conversation.map(([speaker, text], index) => (
                    <motion.div
                      key={index}
                      className={cx("cc-bubble", speaker === "agent" ? "cc-bubble--agent" : "cc-bubble--user")}
                      style={speaker === "agent" ? { background: "var(--color-white)" } : undefined}
                      variants={{
                        hidden: { opacity: 0, y: 10, scale: 0.98 },
                        show: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.4, ease: EASE_OUT } },
                      }}
                    >
                      <div className="cc-bubble__who">{speaker === "agent" ? current.agent : "Caller"}</div>
                      {text}
                    </motion.div>
                  ))}
                </motion.div>

                <div className={styles.useFields}>
                  <span className="cc-label w-100 mb-1">Captured automatically</span>
                  {current.fields.map((field) => (
                    <span key={field} className="cc-chip"><Check size={12} /> <span>{field}</span></span>
                  ))}
                </div>

                <div className={styles.useFoot}>
                  <span className="cc-muted" style={{ fontSize: 13.5 }}>Try it from your browser — no phone needed.</span>
                  <ButtonLink href={`/demo?agentId=${current.id}`} iconRight={<ArrowUpRight size={14} />}>
                    Try the {current.label.toLowerCase()} agent
                  </ButtonLink>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─────────────────────────────────────────
   CTA + FAQ + FOOTER
───────────────────────────────────────── */
function CTABanner({ onRequestDemo }) {
  return (
    <section className={styles.section}>
      <div className={styles.container}>
        <div className={styles.cta} data-reveal>
          <div>
            <span className="cc-eyebrow" style={{ color: "var(--paper-500)" }}>Ready when you are</span>
            <h2 className={styles.ctaTitle} data-split>
              Ready to automate your <em>calls?</em>
            </h2>
            <p className={styles.ctaCopy}>
              Start with a browser demo in minutes, then connect your numbers and launch your first outbound campaign.
            </p>
          </div>
          <div className={styles.ctaActions}>
            <Button variant="light" size="lg" onClick={onRequestDemo} iconRight={<ArrowUpRight size={16} />}>
              Book strategy call
            </Button>
            <ButtonLink href="/demo" variant="outline-light" size="lg" icon={<Play size={14} fill="currentColor" />}>
              Try live demo
            </ButtonLink>
            <div className={styles.ctaWave}><Waveform active bars={30} /></div>
          </div>
        </div>
      </div>
    </section>
  );
}

function FAQ() {
  const [open, setOpen] = useState(0);
  return (
    <section id="faq" className={styles.section} style={{ scrollMarginTop: 96 }}>
      <div className={styles.container}>
        <div className={styles.faqGrid}>
          <div>
            <span className="cc-eyebrow">Questions, answered</span>
            <h2 className={styles.sectionTitle} data-split>
              Everything you&apos;d ask on a <em>first</em> call.
            </h2>
            <p className={styles.sectionLead} style={{ marginTop: 20 }} data-reveal>
              Still curious? Sign in to test an agent yourself, or send us your use case and we&apos;ll set one up.
            </p>
          </div>
          <div className={styles.faqList} data-reveal>
            {FAQS.map((item, index) => {
              const expanded = open === index;
              return (
                <div key={item.q} className={cx(styles.faqItem, expanded && styles.faqOpen)}>
                  <button
                    type="button"
                    className={styles.faqQuestion}
                    aria-expanded={expanded}
                    aria-controls={`faq-answer-${index}`}
                    onClick={() => setOpen(expanded ? -1 : index)}
                  >
                    {item.q}
                    <span className={styles.faqToggle} aria-hidden="true">
                      {expanded ? <Minus size={15} /> : <Plus size={15} />}
                    </span>
                  </button>
                  <AnimatePresence initial={false}>
                    {expanded && (
                      <motion.div
                        id={`faq-answer-${index}`}
                        className={styles.faqAnswer}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.35, ease: EASE_OUT }}
                      >
                        <p>{item.a}</p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function Footer({ onRequestDemo, onPickUseCase }) {
  return (
    <footer className={styles.footer}>
      <div className={styles.container}>
        <div className={styles.footerGrid}>
          <div className={styles.footerCard} data-reveal>
            <div>
              <div className="d-flex align-items-center gap-3">
                <BrandMark size={34} />
                <span className={styles.brand} style={{ fontSize: 19 }}>Cosmic <span>Chameleon</span></span>
              </div>
              <p className={styles.footerTagline}>
                Next-generation AI voice platform for <em>enterprises.</em>
              </p>
            </div>
            <div>
              <Button onClick={onRequestDemo} iconRight={<ArrowUpRight size={14} />}>Book call</Button>
            </div>
          </div>

          <div className={styles.footerCols}>
            <div className={styles.footerCol}>
              <h4>Platform</h4>
              <ul>
                <li><a href="#platform">Capabilities</a></li>
                <li><a href="#how-it-works">How it works</a></li>
                <li><a href="#use-cases">Use cases</a></li>
                <li><a href="#faq">FAQ</a></li>
              </ul>
            </div>
            <div className={styles.footerCol}>
              <h4>Industries</h4>
              <ul>
                {USE_CASES.map((item) => (
                  <li key={item.id}>
                    <button type="button" onClick={() => onPickUseCase(item.id)}>{item.label}</button>
                  </li>
                ))}
              </ul>
            </div>
            <div className={styles.footerCol}>
              <h4>Get started</h4>
              <ul>
                <li><Link href="/demo">Try live demo</Link></li>
                <li><Link href="/login">Sign in</Link></li>
                <li><button type="button" onClick={onRequestDemo}>Request a demo</button></li>
              </ul>
            </div>
          </div>
        </div>

        <div className={styles.footerBottom}>
          <span>Cosmic Chameleon, Inc. is a registered corporation.</span>
          <span>© 2026 Cosmic Chameleon, Inc.</span>
        </div>
      </div>
    </footer>
  );
}

/* ─────────────────────────────────────────
   PAGE
───────────────────────────────────────── */
export default function LandingPage() {
  const root = useRef(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const [useCase, setUseCase] = useState(USE_CASES[0].id);

  const pickUseCase = (id) => {
    setUseCase(id);
    document.getElementById("use-cases")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  useGSAP(() => {
    const scope = root.current;
    const q = gsap.utils.selector(scope);
    const mm = gsap.matchMedia();

    mm.add(FULL_MOTION_QUERY, () => {
      /* Hero intro */
      const heroSplit = SplitText.create(q("[data-hero-title]"), { type: "words", mask: "words" });
      const intro = gsap.timeline({ defaults: { ease: "expo.out" } });
      intro
        .from(q("[data-hero-eyebrow]"), { y: 16, autoAlpha: 0, duration: 0.8 })
        .from(heroSplit.words, { yPercent: 115, duration: 1.15, stagger: 0.065 }, "<0.1")
        .from(q("[data-hero-fade]"), { y: 22, autoAlpha: 0, duration: 0.9, stagger: 0.1 }, "-=0.8")
        .fromTo(q("[data-plate]"), { clipPath: "inset(100% 0% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 1.5, ease: "expo.inOut" }, 0.1)
        .fromTo(q("[data-plate-img]"), { scale: 1.32 }, { scale: 1.1, duration: 1.9 }, 0.3)
        .from(q("[data-float-card]"), { yPercent: 40, autoAlpha: 0, scale: 0.92, duration: 1, stagger: 0.18 }, 1);

      gsap.to(q("[data-bob]"), { y: -10, duration: 3.2, ease: "sine.inOut", yoyo: true, repeat: -1, stagger: 0.9 });

      gsap.fromTo(q("[data-plate-img]"), { yPercent: -3 }, {
        yPercent: 4,
        ease: "none",
        scrollTrigger: { trigger: q("[data-hero]")[0], start: "top top", end: "bottom top", scrub: true },
      });

      /* Stats count-up */
      q("[data-count]").forEach((el) => {
        const target = parseFloat(el.dataset.count);
        const decimals = Number(el.dataset.decimals || 0);
        const prefix = el.dataset.prefix || "";
        const suffix = el.dataset.suffix || "";
        const counter = { value: 0 };
        const render = () => { el.textContent = `${prefix}${counter.value.toFixed(decimals)}${suffix}`; };
        render();
        gsap.to(counter, {
          value: target,
          duration: 2,
          ease: "power3.out",
          onUpdate: render,
          scrollTrigger: { trigger: el, start: "top 92%", once: true },
        });
      });

      /* Marquee */
      gsap.to(q("[data-marquee-track]"), { xPercent: -50, duration: 42, ease: "none", repeat: -1 });

      /* Section headlines */
      q("[data-split]").forEach((el) => {
        SplitText.create(el, {
          type: "words",
          mask: "words",
          autoSplit: true,
          onSplit: (self) => gsap.from(self.words, {
            yPercent: 110,
            duration: 1.05,
            ease: "expo.out",
            stagger: 0.05,
            scrollTrigger: { trigger: el, start: "top 86%", once: true },
          }),
        });
      });

      /* Generic reveals */
      const reveals = q("[data-reveal]");
      gsap.set(reveals, { autoAlpha: 0, y: 34 });
      ScrollTrigger.batch(reveals, {
        start: "top 90%",
        once: true,
        onEnter: (batch) => gsap.to(batch, { autoAlpha: 1, y: 0, duration: 1, ease: "expo.out", stagger: 0.1, overwrite: true }),
      });

      /* How-it-works rail draws as you scroll; markers ink in */
      gsap.to(q("[data-rail-fill]"), {
        scaleY: 1,
        ease: "none",
        scrollTrigger: { trigger: q("[data-process]")[0], start: "top 65%", end: "bottom 65%", scrub: 0.6 },
      });
      q("[data-step]").forEach((step) => {
        ScrollTrigger.create({
          trigger: step,
          start: "top 65%",
          onEnter: () => step.setAttribute("data-active", "true"),
          onLeaveBack: () => step.setAttribute("data-active", "false"),
        });
      });

      /* Latency pipeline bars */
      gsap.from(q("[data-latency-fill]"), {
        scaleX: 0,
        duration: 1.3,
        ease: "expo.out",
        stagger: 0.25,
        scrollTrigger: { trigger: q("[data-latency]")[0], start: "top 88%", once: true },
      });
    });

    mm.add(REDUCED_MOTION_QUERY, () => {
      q("[data-step]").forEach((step) => step.setAttribute("data-active", "true"));
      gsap.set(q("[data-rail-fill]"), { scaleY: 1 });
    });

    return () => mm.revert();
  }, { scope: root });

  return (
    <div ref={root} className={styles.page}>
      <Navbar onRequestDemo={() => setRequestOpen(true)} />
      <main>
        <Hero />
        <StatsBar />
        <Marquee />
        <Process onRequestDemo={() => setRequestOpen(true)} />
        <Features />
        <UseCases active={useCase} onChange={setUseCase} />
        <CTABanner onRequestDemo={() => setRequestOpen(true)} />
        <FAQ />
      </main>
      <Footer onRequestDemo={() => setRequestOpen(true)} onPickUseCase={pickUseCase} />
      <RequestAgentModal open={requestOpen} onClose={() => setRequestOpen(false)} title="Request a demo" />
    </div>
  );
}
