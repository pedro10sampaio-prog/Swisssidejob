// ===== SwissSideJob – Node.js / Express Server =====
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'swisssidejob-secret-key-2026';
const DB_PATH = path.join(__dirname, 'data');

// ===== Stripe Setup =====
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY || 'sk_test_DEIN_SECRET_KEY');
const STRIPE_PUBLISHABLE_KEY = process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_DEIN_PUBLISHABLE_KEY';

// ===== Einfache JSON-Datenbank =====
if (!fs.existsSync(DB_PATH)) fs.mkdirSync(DB_PATH);

function readDB(file) {
  const filePath = path.join(DB_PATH, `${file}.json`);
  if (!fs.existsSync(filePath)) return [];
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function writeDB(file, data) {
  fs.writeFileSync(path.join(DB_PATH, `${file}.json`), JSON.stringify(data, null, 2));
}

// ===== Middleware =====
app.use(cors());
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// ===== Auth Middleware =====
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '') || req.cookies?.token;
  if (!token) {
    return res.status(401).json({ error: 'Nicht angemeldet' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token ungültig oder abgelaufen' });
  }
}

// Optional auth – setzt req.user falls Token vorhanden, blockiert aber nicht
function optionalAuth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '') || req.cookies?.token;
  if (token) {
    try {
      req.user = jwt.verify(token, JWT_SECRET);
    } catch (err) { /* ignorieren */ }
  }
  next();
}

// ===== Preise für Inserate (in Rappen, 1 CHF = 100 Rappen) =====
const PRICES = {
  basic: {
    name: 'Basis-Inserat',
    price: 990,       // 9.90 CHF
    duration: 14,     // 14 Tage
    description: '14 Tage sichtbar'
  },
  standard: {
    name: 'Standard-Inserat',
    price: 1990,      // 19.90 CHF
    duration: 30,     // 30 Tage
    description: '30 Tage sichtbar + Hervorhebung'
  },
  premium: {
    name: 'Premium-Inserat',
    price: 3990,      // 39.90 CHF
    duration: 60,     // 60 Tage
    description: '60 Tage sichtbar + Top-Platzierung'
  }
};

// ===== AUTH API Routes =====

// Registrieren
app.post('/api/auth/register', async (req, res) => {
  const { name, email, password } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Alle Felder sind Pflichtfelder' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Passwort muss mindestens 4 Zeichen lang sein' });
  }

  const users = readDB('users');

  if (users.find(u => u.email === email.toLowerCase())) {
    return res.status(400).json({ error: 'Diese E-Mail-Adresse ist bereits registriert' });
  }
  if (users.find(u => u.name === name)) {
    return res.status(400).json({ error: 'Dieser Name ist bereits vergeben' });
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  const user = {
    id: Date.now(),
    name,
    email: email.toLowerCase(),
    password: hashedPassword,
    createdAt: new Date().toISOString()
  };

  users.push(user);
  writeDB('users', users);

  const token = jwt.sign({ id: user.id, name: user.name, email: user.email }, JWT_SECRET, { expiresIn: '7d' });

  res.json({
    token,
    user: { id: user.id, name: user.name, email: user.email }
  });
});

// Anmelden
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'E-Mail und Passwort sind Pflichtfelder' });
  }

  const users = readDB('users');
  const user = users.find(u => u.email === email.toLowerCase());

  if (!user) {
    return res.status(401).json({ error: 'E-Mail oder Passwort falsch' });
  }

  const validPassword = await bcrypt.compare(password, user.password);
  if (!validPassword) {
    return res.status(401).json({ error: 'E-Mail oder Passwort falsch' });
  }

  const token = jwt.sign({ id: user.id, name: user.name, email: user.email }, JWT_SECRET, { expiresIn: '7d' });

  res.json({
    token,
    user: { id: user.id, name: user.name, email: user.email }
  });
});

// Aktuellen Benutzer abrufen
app.get('/api/auth/me', authMiddleware, (req, res) => {
  const users = readDB('users');
  const user = users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
  res.json({ id: user.id, name: user.name, email: user.email });
});

// Passwort ändern
app.post('/api/auth/change-password', authMiddleware, async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Beide Passwörter sind Pflichtfelder' });
  }
  if (newPassword.length < 4) {
    return res.status(400).json({ error: 'Neues Passwort muss mindestens 4 Zeichen lang sein' });
  }

  const users = readDB('users');
  const user = users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });

  const validPassword = await bcrypt.compare(currentPassword, user.password);
  if (!validPassword) {
    return res.status(401).json({ error: 'Aktuelles Passwort ist falsch' });
  }

  user.password = await bcrypt.hash(newPassword, 10);
  writeDB('users', users);

  res.json({ message: 'Passwort erfolgreich geändert' });
});

// ===== JOB API Routes =====

// Alle offenen Jobs abrufen
app.get('/api/jobs', optionalAuth, (req, res) => {
  const jobs = readDB('jobs');
  // Passwörter aus Bewerber-Daten entfernen
  const safeJobs = jobs.map(j => ({
    ...j,
    applicants: j.applicants?.map(a => ({ name: a.name, message: a.message, date: a.date })) || []
  }));
  res.json(safeJobs);
});

// Einzelnen Job abrufen
app.get('/api/jobs/:id', optionalAuth, (req, res) => {
  const jobs = readDB('jobs');
  const job = jobs.find(j => j.id === parseInt(req.params.id));
  if (!job) return res.status(404).json({ error: 'Job nicht gefunden' });
  res.json({
    ...job,
    applicants: job.applicants?.map(a => ({ name: a.name, message: a.message, date: a.date })) || []
  });
});

// Neuen Job erstellen (geschützt)
app.post('/api/jobs', authMiddleware, (req, res) => {
  const { title, description, category, location, type, price, priceType, plan } = req.body;

  if (!title || !description || !category || !location || !price) {
    return res.status(400).json({ error: 'Bitte alle Pflichtfelder ausfüllen' });
  }

  const jobs = readDB('jobs');
  const durations = { basic: 14, standard: 30, premium: 60 };

  const job = {
    id: Date.now(),
    title,
    description,
    category,
    location,
    type: type || 'einmalig',
    price: parseInt(price),
    priceType: priceType || 'pauschal',
    postedBy: req.user.name,
    postedById: req.user.id,
    date: new Date().toISOString().slice(0, 10),
    status: 'offen',
    applicants: [],
    plan: plan || 'basic',
    daysActive: durations[plan] || 14,
    highlighted: plan === 'standard' || plan === 'premium',
    topPlacement: plan === 'premium',
  };

  jobs.unshift(job);
  writeDB('jobs', jobs);

  res.json(job);
});

// Auf Job bewerben (geschützt)
app.post('/api/jobs/:id/apply', authMiddleware, (req, res) => {
  const { message } = req.body;
  const jobs = readDB('jobs');
  const job = jobs.find(j => j.id === parseInt(req.params.id));

  if (!job) return res.status(404).json({ error: 'Job nicht gefunden' });
  if (job.status !== 'offen') return res.status(400).json({ error: 'Dieser Job ist nicht mehr offen' });
  if (job.postedById === req.user.id) return res.status(400).json({ error: 'Du kannst dich nicht auf deinen eigenen Job bewerben' });
  if (job.applicants?.some(a => a.userId === req.user.id)) {
    return res.status(400).json({ error: 'Du hast dich bereits beworben' });
  }

  job.applicants = job.applicants || [];
  job.applicants.push({
    userId: req.user.id,
    name: req.user.name,
    message: message || 'Ich habe Interesse!',
    date: new Date().toISOString()
  });

  writeDB('jobs', jobs);
  res.json({ message: 'Bewerbung erfolgreich gesendet!' });
});

// Bewerber annehmen (geschützt)
app.post('/api/jobs/:id/accept', authMiddleware, (req, res) => {
  const { applicantName } = req.body;
  const jobs = readDB('jobs');
  const job = jobs.find(j => j.id === parseInt(req.params.id));

  if (!job) return res.status(404).json({ error: 'Job nicht gefunden' });
  if (job.postedById !== req.user.id) return res.status(403).json({ error: 'Nur der Ersteller kann Bewerber annehmen' });
  if (job.status !== 'offen') return res.status(400).json({ error: 'Dieser Job ist bereits vergeben' });

  const feeRate = job.priceType === 'stunde' ? 0.2 : 0.1;
  const fee = (job.price * feeRate).toFixed(2);

  job.status = 'vergeben';
  job.acceptedApplicant = applicantName;
  job.fee = parseFloat(fee);

  writeDB('jobs', jobs);
  res.json({ message: `${applicantName} wurde angenommen!`, fee });
});

// Job löschen (geschützt)
app.delete('/api/jobs/:id', authMiddleware, (req, res) => {
  let jobs = readDB('jobs');
  const job = jobs.find(j => j.id === parseInt(req.params.id));

  if (!job) return res.status(404).json({ error: 'Job nicht gefunden' });
  if (job.postedById !== req.user.id) return res.status(403).json({ error: 'Nur der Ersteller kann den Job löschen' });

  jobs = jobs.filter(j => j.id !== parseInt(req.params.id));
  writeDB('jobs', jobs);
  res.json({ message: 'Job gelöscht' });
});

// ===== STRIPE API Routes =====

// Stripe Publishable Key + Preise
app.get('/api/config', (req, res) => {
  res.json({
    publishableKey: STRIPE_PUBLISHABLE_KEY,
    prices: PRICES
  });
});

// Stripe Checkout Session erstellen
app.post('/api/create-checkout-session', async (req, res) => {
  const { plan, jobTitle } = req.body;

  if (!plan || !PRICES[plan]) {
    return res.status(400).json({ error: 'Ungültiger Plan' });
  }

  const priceInfo = PRICES[plan];
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'chf',
          product_data: {
            name: `${priceInfo.name}: ${jobTitle || 'Inserat'}`,
            description: priceInfo.description,
          },
          unit_amount: priceInfo.price,
        },
        quantity: 1,
      }],
      mode: 'payment',
      success_url: `${baseUrl}/#payment-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/#new`,
      metadata: {
        plan: plan,
        job_title: jobTitle || 'Inserat',
      }
    });

    res.json({ sessionId: session.id, url: session.url });

  } catch (err) {
    // Wenn Stripe-Key ungültig → Demo-Modus
    if (err.type === 'StripeAuthenticationError') {
      console.log('⚠️  Stripe Demo-Modus aktiv (kein gültiger API-Key)');
      res.json({
        sessionId: `demo_session_${plan}`,
        url: null,
        demo: true,
        plan: plan,
        price: priceInfo.price / 100
      });
    } else {
      console.error('Stripe Fehler:', err.message);
      res.status(500).json({ error: err.message });
    }
  }
});

// Zahlung verifizieren
app.post('/api/verify-payment', async (req, res) => {
  const { sessionId } = req.body;

  // Demo-Modus
  if (!sessionId || sessionId.startsWith('demo_session_')) {
    return res.json({ paid: true, demo: true });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    res.json({
      paid: session.payment_status === 'paid',
      plan: session.metadata?.plan || 'basic'
    });
  } catch (err) {
    console.error('Verify Fehler:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Stripe Webhook (für Produktions-Einsatz)
app.post('/api/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    return res.status(400).json({ error: 'Webhook Secret nicht konfiguriert' });
  }

  try {
    const event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);

    switch (event.type) {
      case 'checkout.session.completed':
        const session = event.data.object;
        console.log(`✅ Zahlung erfolgreich: ${session.metadata?.job_title} (${session.metadata?.plan})`);
        break;
      default:
        console.log(`Webhook Event: ${event.type}`);
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Webhook Fehler:', err.message);
    res.status(400).json({ error: err.message });
  }
});

// ===== Fallback: index.html für SPA =====
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ===== Server starten =====
app.listen(PORT, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════════════╗');
  console.log('  ║                                          ║');
  console.log(`  ║   🇨🇭 SwissSideJob läuft auf Port ${PORT}     ║`);
  console.log(`  ║   🌐 http://localhost:${PORT}              ║`);
  console.log('  ║                                          ║');
  console.log('  ╚══════════════════════════════════════════╝');
  console.log('');

  if (process.env.STRIPE_SECRET_KEY && !process.env.STRIPE_SECRET_KEY.includes('DEIN')) {
    console.log('  ✅ Stripe API-Key erkannt');
  } else {
    console.log('  ⚠️  Stripe Demo-Modus (kein gültiger Key in .env)');
    console.log('  → Trage deinen Key in .env ein für echte Zahlungen');
  }
  console.log('');
});
