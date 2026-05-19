import { Router } from 'express';
import { getNotificationsBySector, markNotificationReadForSector, markAllNotificationsRead, getUnreadCount, getLoteHistory } from '../db/index.js';

const router = Router();

// GET /api/notifications?sector=balanca&limit=50&offset=0
router.get('/', (req, res) => {
  try {
    const sector = req.user!.sectorId;
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const offset = parseInt(req.query.offset as string) || 0;
    const rows = getNotificationsBySector(sector, limit, offset);
    res.json(rows);
  } catch (error: any) {
    console.error('Error fetching notifications:', error);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

// PATCH /api/notifications/:id/read
router.patch('/:id/read', (req, res) => {
  try {
    markNotificationReadForSector(req.params.id, req.user!.sectorId);
    res.json({ success: true });
  } catch (error: any) {
    console.error('Error marking notification as read:', error);
    res.status(500).json({ error: 'Failed to mark notification as read' });
  }
});

// POST /api/notifications/read-all?sector=balanca
router.post('/read-all', (req, res) => {
  try {
    const sector = req.user!.sectorId;
    markAllNotificationsRead(sector);
    res.json({ success: true });
  } catch (error: any) {
    console.error('Error marking all notifications as read:', error);
    res.status(500).json({ error: 'Failed to mark all notifications as read' });
  }
});

// GET /api/notifications/unread-count?sector=balanca
router.get('/unread-count', (req, res) => {
  try {
    const sector = req.user!.sectorId;
    const count = getUnreadCount(sector);
    res.json({ count });
  } catch (error: any) {
    console.error('Error getting unread count:', error);
    res.status(500).json({ error: 'Failed to get unread count' });
  }
});

// GET /api/notifications/lote-history/:lotId
router.get('/lote-history/:lotId', (req, res) => {
  try {
    const history = getLoteHistory(req.params.lotId);
    res.json(history);
  } catch (error: any) {
    console.error('Error fetching lote history:', error);
    res.status(500).json({ error: 'Failed to fetch lote history' });
  }
});

export default router;
