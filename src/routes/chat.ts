import { Router } from 'express';

const router = Router();

router.use((_req, res) => {
  res.status(410).json({ error: 'Chat interno desativado.' });
});

export default router;
