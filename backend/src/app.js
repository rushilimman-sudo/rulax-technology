const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const { isSupabaseConfigured } = require('./services/supabaseClient');
const authRoutes = require('./routes/authRoutes');
const aiRoutes = require('./routes/aiRoutes');
const actionRoutes = require('./routes/actionRoutes');
const memoryRoutes = require('./routes/memoryRoutes');
const capabilitiesRoutes = require('./routes/capabilitiesRoutes');
const deviceRoutes = require('./routes/deviceRoutes');

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || env.nodeEnv === 'production' || origin === env.clientUrl) {
        callback(null, true);
        return;
      }
      callback(new Error('Origin is not allowed by CORS.'));
    },
    credentials: true
  })
);
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());

app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'Rulax Technology Auth API',
    tagline: 'Technology Beyond Limits.',
    database: isSupabaseConfigured() ? 'supabase' : 'local-json',
    timestamp: new Date().toISOString()
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/actions', actionRoutes);
app.use('/api/memory', memoryRoutes);
app.use('/api/capabilities', capabilitiesRoutes);
app.use('/api/device', deviceRoutes);

const frontendDist = path.join(__dirname, '../../frontend/dist');
app.use(express.static(frontendDist));

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) {
    next();
    return;
  }
  res.sendFile(path.join(frontendDist, 'index.html'));
});

app.use((err, req, res, next) => {
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    ...(err.code ? { code: err.code } : {}),
    message: err.message || 'Internal server error.'
  });
});

module.exports = app;
