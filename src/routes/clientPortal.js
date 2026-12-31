const express = require('express');
const router = express.Router();
const { requireClient } = require('../middleware/requireRole');

router.use(requireClient);

router.use((req, res) => res.status(410).json({ error: 'This portal is gone; use /api/portal' }));

module.exports = router;
