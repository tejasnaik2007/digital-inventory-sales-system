import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { ArrowRight, ArrowUp, BarChart3, Boxes, Check, ChevronDown, Shield, Sparkles, Truck, Wallet } from 'lucide-react';
import { api, errorMessage } from '../api.js';
import { Brand, Photo, useToast } from '../ui.jsx';

const features = [
  { icon: Boxes, title: 'Live inventory', copy: 'SKU, barcode, cost, price, and stock that stays honest after every sale and receipt.' },
  { icon: Wallet, title: 'Sales that balance', copy: 'Discounts, tax, and payment status calculated on the server, with invoices you can print or download.' },
  { icon: Truck, title: 'Purchasing', copy: 'Order from suppliers and receive stock once. A second receipt cannot inflate the shelf.' },
  { icon: BarChart3, title: 'Decisions, not dashboards for show', copy: 'Revenue, profit, and stock charts are aggregations of your own records.' },
  { icon: Shield, title: 'A business of your own', copy: 'Every product, customer, and sale is scoped to your account. Another company cannot read it.' },
  { icon: Sparkles, title: 'Built to deploy', copy: 'The app ships to Vercel. The API ships to Render. Images live on Cloudinary. Data lives on Atlas.' },
];

const steps = [
  ['Create your workspace', 'Register with your name, email, and phone. Google sign-in is ready when you add OAuth credentials.'],
  ['Load the catalog', 'Add products, import a CSV, and set minimum stock so low-stock alerts have somewhere to land.'],
  ['Sell and restock', 'A sale deducts stock. A cancellation puts it back. A received purchase increases it once.'],
  ['Read the books', 'Daily through annual reports export to CSV and PDF from the same numbers on the dashboard.'],
];

const plans = [
  ['Starter', '$0', 'Run the platform yourself', ['Unlimited products', 'Sales and purchases', 'CSV import and export']],
  ['Growth', '$49', 'For a busy counter', ['Everything in Starter', 'Priority email', 'Invoice branding']],
  ['Scale', 'Talk to us', 'Several locations, one owner', ['Guided onboarding', 'Admin review', 'Custom domain advice']],
];

const faqs = [
  ['Is the dashboard using sample numbers?', 'No. Totals, charts, and lists are queries against your MongoDB records. An empty account shows zeros.'],
  ['Can two businesses see each other?', 'No. The API filters every business query by the signed-in owner. Admin routes are a separate role and are rejected for everyone else.'],
  ['What if I sell the last unit twice?', 'Stock updates are conditional. The second sale is rejected, including when both requests arrive together.'],
  ['Where do product photos go?', 'The API uploads them to your Cloudinary account. Without those credentials, products still save and the image control explains what is missing.'],
];

function useCount(target, active) {
  const reduce = useReducedMotion();
  const [value, setValue] = useState(reduce || !active ? target : 0);
  useEffect(() => {
    if (!active || reduce) {
      setValue(target);
      return undefined;
    }
    let frame;
    const start = performance.now();
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / 900);
      setValue(Math.round(target * progress));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, reduce, target]);
  return value;
}

function Counter({ value, label }) {
  const reduce = useReducedMotion();
  const [seen, setSeen] = useState(false);
  const shown = useCount(value, seen);
  return (
    <motion.div onViewportEnter={() => setSeen(true)} viewport={{ once: true }} className="card px-4 py-5">
      <p className="font-[family-name:var(--font-display)] text-3xl text-cyan">{reduce ? value : shown}</p>
      <p className="mt-1 text-sm text-muted">{label}</p>
    </motion.div>
  );
}

export function Landing() {
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll();
  const y = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : 120]);
  const [openFaq, setOpenFaq] = useState(0);
  const [showTop, setShowTop] = useState(false);
  const [contact, setContact] = useState({ name: '', email: '', company: '', message: '' });
  const [sending, setSending] = useState(false);
  const toast = useToast();

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 500);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const fade = reduce ? {} : {
    initial: { opacity: 0, y: 28 },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, margin: '-80px' },
    transition: { duration: 0.55, ease: 'easeOut' },
  };

  async function sendContact(event) {
    event.preventDefault();
    setSending(true);
    try {
      await api.post('/api/contact', contact);
      toast('Message received. We will reply by email.');
      setContact({ name: '', email: '', company: '', message: '' });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="bg-night text-ink">
      <motion.div className="fixed inset-x-0 top-0 z-[60] h-1 origin-left bg-gradient-to-r from-blue via-violet to-cyan" style={{ scaleX: scrollYProgress }} />
      <header className="sticky top-0 z-40 border-b border-line bg-night/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Brand />
          <nav className="hidden items-center gap-5 text-sm text-muted md:flex">
            <a href="#features">Features</a>
            <a href="#inventory">Inventory</a>
            <a href="#sales">Sales</a>
            <a href="#analytics">Analytics</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link className="btn btn-ghost px-3 py-2 text-sm" to="/login">Sign in</Link>
            <Link className="btn btn-primary px-3 py-2 text-sm" to="/register">Get Started</Link>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <motion.div style={{ y }} className="pointer-events-none absolute -top-24 right-0 h-80 w-80 rounded-full bg-blue/30 blur-3xl" />
        <motion.div style={{ y }} className="pointer-events-none absolute top-40 left-0 h-72 w-72 rounded-full bg-violet/25 blur-3xl" />
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 lg:grid-cols-[1.05fr_0.95fr] lg:py-24">
          <div>
            <p className="mb-4 inline-flex rounded-full border border-line bg-panel px-3 py-1 text-xs tracking-[0.18em] text-cyan uppercase">Inventory operating system</p>
            <h1 className="font-[family-name:var(--font-display)] text-4xl leading-tight font-semibold sm:text-6xl">Smarter Inventory. Better Decisions. Bigger Growth.</h1>
            <p className="mt-5 max-w-xl text-lg text-muted">Manage your inventory, track sales, monitor stock and grow your business with one powerful platform.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link className="btn btn-primary" to="/register">Get Started <ArrowRight size={18} /></Link>
              <button className="btn btn-ghost" type="button" onClick={() => document.getElementById('features')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' })}>Explore Features</button>
            </div>
            <div className="mt-10 grid grid-cols-3 gap-3">
              <Counter value={1} label="Business per account" />
              <Counter value={0} label="Shared catalogs" />
              <Counter value={15} label="Minute sessions" />
            </div>
          </div>
          <DashboardMock />
        </div>
      </section>

      <section id="features" className="mx-auto max-w-6xl px-4 py-20">
        <motion.div {...fade}>
          <h2 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl">Everything the counter, the warehouse, and the books need</h2>
          <p className="mt-3 max-w-2xl text-muted">Aurion is the desk you open in the morning: stock, tickets, suppliers, and the numbers behind them.</p>
        </motion.div>
        <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {features.map((feature, index) => (
            <motion.article key={feature.title} className="card p-5 transition hover:-translate-y-1 hover:border-blue/40" {...fade} transition={{ delay: reduce ? 0 : index * 0.06, duration: 0.45 }}>
              <feature.icon className="text-cyan" />
              <h3 className="mt-4 font-[family-name:var(--font-display)] text-xl">{feature.title}</h3>
              <p className="mt-2 text-sm text-muted">{feature.copy}</p>
            </motion.article>
          ))}
        </div>
      </section>

      <VisualBand id="inventory" eyebrow="Inventory management" title="Know what is on the shelf before the customer asks." image="/images/warehouse.svg" alt="Stylized warehouse aisles with labeled stock" points={['Search, sort, filter, and page through the catalog', 'Adjust stock with a reason. Negative quantities are rejected.', 'Import a CSV or export the live catalog.']} reverse={false} />
      <VisualBand id="sales" eyebrow="Sales management" title="A sale is a stock movement with a receipt." image="/images/retail.svg" alt="Stylized retail floor and checkout" points={['Multiple products, a customer, discount, and tax', 'Cash, card, transfer, or UPI, paid or partial', 'Cancel the sale and the quantity returns']} reverse />
      <VisualBand id="analytics" eyebrow="Business analytics" title="Charts that only know your database." image="/images/analytics.svg" alt="Stylized analytics panels and trend lines" points={['Revenue, profit, purchases, and best sellers', 'Daily, weekly, monthly, and annual ranges', 'CSV and PDF from the same report']} reverse={false} />

      <section id="how" className="mx-auto max-w-6xl px-4 py-20">
        <h2 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl">How it works</h2>
        <ol className="mt-8 grid gap-4 md:grid-cols-2">
          {steps.map(([title, copy], index) => (
            <motion.li key={title} className="card p-5" {...fade}>
              <span className="text-sm text-cyan">0{index + 1}</span>
              <h3 className="mt-2 font-[family-name:var(--font-display)] text-xl">{title}</h3>
              <p className="mt-2 text-sm text-muted">{copy}</p>
            </motion.li>
          ))}
        </ol>
      </section>

      <section className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-2">
        <Photo src="/images/products.svg" alt="Stylized product assortment" width={1600} height={1000} className="h-full w-full rounded-3xl object-cover" />
        <div>
          <h2 className="font-[family-name:var(--font-display)] text-3xl">Benefits you feel on a busy afternoon</h2>
          <ul className="mt-6 space-y-3 text-sm text-muted">
            {['No second deduction when a checkout is retried.', 'Low stock and out of stock show up as notifications.', 'Customers with sales are archived, not erased from history.', 'Admins manage the platform. They do not browse your products.'].map((item) => (
              <li key={item} className="flex gap-3"><Check className="mt-0.5 shrink-0 text-cyan" size={18} />{item}</li>
            ))}
          </ul>
        </div>
      </section>

      <section id="pricing" className="mx-auto max-w-6xl px-4 py-20">
        <h2 className="font-[family-name:var(--font-display)] text-3xl">Pricing</h2>
        <p className="mt-2 text-muted">Software pricing for planning. Billing is not charged inside the app.</p>
        <div className="mt-8 grid gap-4 lg:grid-cols-3">
          {plans.map(([name, price, blurb, items]) => (
            <article key={name} className="card p-6">
              <h3 className="font-[family-name:var(--font-display)] text-2xl">{name}</h3>
              <p className="mt-3 text-3xl">{price}</p>
              <p className="mt-2 text-sm text-muted">{blurb}</p>
              <ul className="mt-4 space-y-2 text-sm">{items.map((item) => <li key={item}>{item}</li>)}</ul>
              <Link className="btn btn-primary mt-6 w-full" to="/register">Get Started</Link>
            </article>
          ))}
        </div>
      </section>

      <section id="faq" className="mx-auto max-w-3xl px-4 py-10">
        <h2 className="font-[family-name:var(--font-display)] text-3xl">FAQ</h2>
        <div className="mt-6 space-y-3">
          {faqs.map(([question, answer], index) => (
            <div key={question} className="card overflow-hidden">
              <button className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left" type="button" aria-expanded={openFaq === index} onClick={() => setOpenFaq(openFaq === index ? -1 : index)}>
                {question}
                <ChevronDown className={openFaq === index ? 'rotate-180' : ''} />
              </button>
              {openFaq === index ? <p className="px-4 pb-4 text-sm text-muted">{answer}</p> : null}
            </div>
          ))}
        </div>
      </section>

      <section id="contact" className="mx-auto max-w-3xl px-4 py-16">
        <h2 className="font-[family-name:var(--font-display)] text-3xl">Contact</h2>
        <form className="card mt-6 space-y-3 p-5" onSubmit={sendContact}>
          <input className="field" required placeholder="Name" value={contact.name} onChange={(event) => setContact({ ...contact, name: event.target.value })} />
          <input className="field" required type="email" placeholder="Email" value={contact.email} onChange={(event) => setContact({ ...contact, email: event.target.value })} />
          <input className="field" placeholder="Company" value={contact.company} onChange={(event) => setContact({ ...contact, company: event.target.value })} />
          <textarea className="field min-h-32" required minLength={10} placeholder="How can we help?" value={contact.message} onChange={(event) => setContact({ ...contact, message: event.target.value })} />
          <button className="btn btn-primary" disabled={sending} type="submit">{sending ? 'Sending…' : 'Send message'}</button>
        </form>
      </section>

      <footer className="border-t border-line px-4 py-10">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <Brand />
          <p className="text-sm text-muted">© {new Date().getFullYear()} Aurion. Inventory for operators who want the numbers to match the shelf.</p>
        </div>
      </footer>
      {showTop ? (
        <button className="btn btn-primary fixed right-4 bottom-4 z-40 px-3 py-3" type="button" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })}>
          <ArrowUp size={18} />
        </button>
      ) : null}
    </div>
  );
}

function DashboardMock() {
  const reduce = useReducedMotion();
  const float = reduce ? {} : { animate: { y: [0, -10, 0] }, transition: { duration: 6, repeat: Infinity, ease: 'easeInOut' } };
  return (
    <div className="relative">
      <motion.div {...float} className="glass rounded-3xl p-4">
        <div className="grid grid-cols-3 gap-2">
          {[['Revenue', 'Live'], ['On hand', 'Live'], ['Alerts', 'Live']].map(([label, value]) => (
            <div key={label} className="rounded-2xl bg-night/70 p-3">
              <p className="text-xs text-muted">{label}</p>
              <p className="font-[family-name:var(--font-display)] text-xl">{value}</p>
            </div>
          ))}
        </div>
        <Photo src="/images/analytics.svg" alt="Preview of an Aurion analytics panel" width={1600} height={1000} eager className="mt-3 h-52 w-full rounded-2xl object-cover" />
      </motion.div>
      <motion.div {...float} className="glass absolute -bottom-6 -left-2 hidden rounded-2xl px-4 py-3 text-sm sm:block">
        Sale INV-1042 · stock updated
      </motion.div>
    </div>
  );
}

function VisualBand({ id, eyebrow, title, image, alt, points, reverse }) {
  const reduce = useReducedMotion();
  return (
    <section id={id} className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-16 lg:grid-cols-2">
      <motion.div className={reverse ? 'lg:order-2' : ''} initial={reduce ? false : { opacity: 0, x: reverse ? 24 : -24 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ duration: 0.5 }}>
        <p className="text-xs tracking-[0.18em] text-cyan uppercase">{eyebrow}</p>
        <h2 className="mt-2 font-[family-name:var(--font-display)] text-3xl">{title}</h2>
        <ul className="mt-5 space-y-2 text-sm text-muted">{points.map((point) => <li key={point}>• {point}</li>)}</ul>
      </motion.div>
      <Photo src={image} alt={alt} width={1600} height={1000} className={`h-80 w-full rounded-3xl object-cover ${reverse ? 'lg:order-1' : ''}`} />
    </section>
  );
}
