// ===== SwissSideJob – Node.js / Express Server =====
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ===== Stripe Setup =====
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY || 'sk_test_DEIN_SECRET_KEY');
const STRIPE_PUBLISHABLE_KEY = process.env.STRIPE_PUBLISHABLE_KEY || 'pk_test_DEIN_PUBLISHABLE_KEY';

// ===== Middleware =====
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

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

// ===== API Routes =====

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
