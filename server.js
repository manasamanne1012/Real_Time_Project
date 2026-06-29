require('dotenv').config();
const express = require('express');
const http = require('http');
const mongoose = require('mongoose');
const socketIo = require('socket.io');
const cors = require('cors');
const path = require('path');
const Board = require('./server/models/Board'); 

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// Middleware
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// Database Connection
mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('.......MongoDB Connected.......'))
    .catch(err => console.error(err));

// Routes
app.use('/api/auth', require('./server/routes/auth'));
app.use('/api/boards', require('./server/routes/boards'));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Store room data with throttling and batch operations
const roomData = {};
const drawThrottle = {}; // Track draw event throttling per room
const DRAW_THROTTLE_MS = 50; // Batch draw events every 50ms

// ============================================================================
// SOCKET.IO LOGIC (server-authoritative action history)
// ============================================================================

io.on('connection', (socket) => {
    console.log('✓ Client connected:', socket.id);

    // Rebuild derived state (paths) from ordered actions
    const rebuildRoomState = (roomId) => {
        const room = roomData[roomId];
        if (!room) return;

        room.paths = [];

        // Apply actions in order to derive current state
        (room.actions || []).forEach(action => {
            if (action.undone) return;

            if (action.type === 'clear') {
                room.paths = [];
            } else if (action.type === 'stroke') {
                room.paths.push(action.payload);
            }
        });
    };

    // Broadcast board state (used for initial sync)
    const broadcastState = (roomId) => {
        if (!roomData[roomId]) return;
        rebuildRoomState(roomId);
        const room = roomData[roomId];
        io.to(roomId).emit('board-state', {
            actions: room.actions || [],
            paths: room.paths || []
        });
    };

    // Join room and load board state
    socket.on('join-room', async (roomId) => {
        if (!roomId) return;
        socket.join(roomId);
        console.log(`✓ User ${socket.id} joined room: ${roomId}`);

        if (!roomData[roomId]) {
            roomData[roomId] = {
                actions: [],            // ordered list of action objects
                paths: []
            };

            try {
                const board = await Board.findById(roomId);
                if (board && board.data) {
                    roomData[roomId].actions = board.data.actions || [];
                    rebuildRoomState(roomId);
                    console.log(`✓ Loaded board: ${roomData[roomId].paths.length} strokes`);
                }
            } catch (err) {
                console.error('Error loading board:', err);
            }
        }

        broadcastState(roomId);
    });

    // Handle pencil/eraser drawing (throttled)
    socket.on('draw', (data) => {
        const { roomId } = data;
        // Accept 0 coordinates; only reject when x/y are null/undefined
        if (!roomId || data.x == null || data.y == null) return;

        if (!drawThrottle[roomId]) {
            drawThrottle[roomId] = { timer: null, buffer: [] };
        }

        drawThrottle[roomId].buffer.push(data);

        // Set throttle timer if not already active
        if (!drawThrottle[roomId].timer) {
            drawThrottle[roomId].timer = setTimeout(() => {
                // Broadcast all buffered draw events at once
                socket.to(roomId).emit('draw-batch', {
                    events: drawThrottle[roomId].buffer,
                    userId: socket.id
                });

                drawThrottle[roomId].buffer = [];
                drawThrottle[roomId].timer = null;
            }, DRAW_THROTTLE_MS);
        }
    });

    // Handle stroke completion (save to history as an action)
    socket.on('save-stroke', (data) => {
        const { roomId, path } = data;
        if (!roomId || !path) return;

        if (!roomData[roomId]) {
            roomData[roomId] = { actions: [], paths: [] };
        }

        // Create an action for this stroke
        const action = {
            id: Date.now().toString() + '-' + Math.random().toString(36).slice(2, 10),
            type: 'stroke',
            userId: socket.id,
            timestamp: Date.now(),
            payload: path,
            undone: false
        };

        roomData[roomId].actions.push(action);
        // Rebuild derived state and broadcast history to clients
        rebuildRoomState(roomId);
        socket.to(roomId).emit('stroke-completed', { path, userId: socket.id });
        io.to(roomId).emit('history-updated', {
            actions: roomData[roomId].actions,
            paths: roomData[roomId].paths
        });
        console.log(`✓ Stroke saved to room: ${roomId} (actions: ${roomData[roomId].actions.length})`);
    });


    // Server-authoritative undo: revert last action by requesting user
    socket.on('perform-undo', (data) => {
        const { roomId } = data;
        if (!roomId || !roomData[roomId]) return;

        const room = roomData[roomId];
        // Find last non-undone action by this user
        for (let i = room.actions.length - 1; i >= 0; i--) {
            const act = room.actions[i];
            if (act.userId === socket.id && !act.undone) {
                act.undone = true;
                rebuildRoomState(roomId);

                // Broadcast updated history/state to all clients
                io.to(roomId).emit('history-updated', {
                    actions: room.actions,
                    paths: room.paths,
                    lastActionId: act.id,
                    action: 'undo',
                    userId: socket.id
                });
                console.log(`✓ Undo by ${socket.id} in room: ${roomId}`);
                break;
            }
        }
    });

    // Server-authoritative redo: reapply last undone action by requesting user
    socket.on('perform-redo', (data) => {
        const { roomId } = data;
        if (!roomId || !roomData[roomId]) return;

        const room = roomData[roomId];
        // Find last undone action by this user (closest to end)
        for (let i = room.actions.length - 1; i >= 0; i--) {
            const act = room.actions[i];
            if (act.userId === socket.id && act.undone) {
                act.undone = false;
                rebuildRoomState(roomId);

                io.to(roomId).emit('history-updated', {
                    actions: room.actions,
                    paths: room.paths,
                    lastActionId: act.id,
                    action: 'redo',
                    userId: socket.id
                });
                console.log(`✓ Redo by ${socket.id} in room: ${roomId}`);
                break;
            }
        }
    });

    // Clean up on disconnect
    socket.on('disconnect', () => {
        // Clean up throttle timers
        Object.keys(drawThrottle).forEach(roomId => {
            if (drawThrottle[roomId].timer) {
                clearTimeout(drawThrottle[roomId].timer);
            }
        });
        console.log(`✗ Client disconnected: ${socket.id}`);
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`\nServer running on port ${PORT}`);
    console.log(`Available at http://localhost:${PORT}\n`); 
});
