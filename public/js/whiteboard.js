// ============================================================================
// REAL-TIME COLLABORATIVE WHITEBOARD - v4.0
// Full responsiveness + Instant drawing synchronization with WebSockets
// ============================================================================

// Extract board ID from URL
const boardId = new URLSearchParams(window.location.search).get('id');
if (!boardId) {
    alert('Invalid board ID');
    window.location.href = 'dashboard.html';
}

// Authentication
const token = localStorage.getItem('token');
if (!token) window.location.href = 'login.html';

// =======================
// STATE & CONFIGURATION
// =======================

const canvas = document.getElementById('whiteboard');
const ctx = canvas.getContext('2d');

// Canvas state
let isDrawing = false;
let currentTool = 'pencil';
let currentColor = '#000000';
let currentWidth = 2;

// Drawing state
let allStrokes = [];
let actionHistory = []; // server-authoritative ordered actions

// Current stroke for real-time sync
let lastX = 0;
let lastY = 0;
let currentStrokePoints = [];
let currentStrokeId = null; // Unique ID for collaborative tracking

// Auto-save state
let autosaveTimer = null;
let saveInProgress = false;
const AUTOSAVE_DELAY = 1000;

// Socket.IO
let socket = null;
let isSocketConnected = false;
let userId = null; // Current user ID from socket

// Board state
let boardData = null;

// Remote drawing buffer for smooth real-time updates
const remoteDrawBuffer = {};

// =======================
// CANVAS SETUP
// =======================

function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    
    // Redraw all strokes after resize
    redrawCanvas();
}

function redrawCanvas() {
    // Clear canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Redraw all strokes from history
    allStrokes.forEach(stroke => {
        drawStroke(stroke, ctx);
    });
}

function drawStroke(stroke, targetCtx) {
    if (!stroke || !stroke.points || stroke.points.length === 0) return;
    
    // Set stroke properties
    if (stroke.tool === 'eraser') {
        targetCtx.globalCompositeOperation = 'destination-out';
        targetCtx.strokeStyle = 'rgba(0,0,0,1)'; // Color doesn't matter for eraser
    } else {
        targetCtx.globalCompositeOperation = 'source-over';
        targetCtx.strokeStyle = stroke.color || '#000000';
    }
    
    targetCtx.lineWidth = stroke.width || 2;
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    
    // Draw line segments
    const points = stroke.points;
    for (let i = 1; i < points.length; i++) {
        targetCtx.beginPath();
        targetCtx.moveTo(points[i - 1].x, points[i - 1].y);
        targetCtx.lineTo(points[i].x, points[i].y);
        targetCtx.stroke();
    }
    
    // Reset composite operation
    targetCtx.globalCompositeOperation = 'source-over';
}

window.addEventListener('resize', () => {
    resizeCanvas();
});

resizeCanvas();

// =======================
// SOCKET.IO CONNECTION
// =======================

function initializeSocket() {
    socket = io();

    socket.on('connect', () => {
        console.log('✓ Connected to server:', socket.id);
        userId = socket.id;
        isSocketConnected = true;
        socket.emit('join-room', boardId);
    });

    socket.on('board-state', (state) => {
        console.log('✓ Board state synced:', state);
        // Load initial board state
        actionHistory = state.actions || [];
        if (state.paths && state.paths.length > 0) {
            allStrokes = state.paths;
            redrawCanvas();
        }
        updateUndoRedoButtons();
    });

    // Receive authoritative history updates from server
    socket.on('history-updated', (data) => {
        if (!data) return;
        // Replace local action history with server-authoritative list
        actionHistory = data.actions || [];

        // Apply derived paths provided by server
        if (data.paths) {
            allStrokes = data.paths;
        }
        redrawCanvas();
        updateUndoRedoButtons();
    });

    // Real-time draw events from other users
    socket.on('draw-batch', (data) => {
        const { events, userId: remoteUserId } = data;
        if (remoteUserId === userId) return; // Ignore own events

        // Process batch of draw events
        events.forEach(event => {
            // Draw remote user's stroke in real-time
            drawRemotePoint(event);
        });
    });

    // Listen for completed strokes from other users
    socket.on('stroke-completed', (data) => {
        const { path, userId: remoteUserId } = data;
        if (remoteUserId === userId) return; // Ignore own events
        
        if (path && path.points && path.points.length > 0) {
            allStrokes.push(path);
            redrawCanvas();
        }
    });

    // Listen for remote state updates (undo/redo from other users)
    socket.on('board-state-update', (data) => {
        const { strokes, action, userId: remoteUserId } = data;
        
        // Only apply if from another user (not own event echoed back)
        if (remoteUserId !== userId && strokes) {
            allStrokes = strokes;
            redrawCanvas();
            updateUndoRedoButtons();
        }
    });

    // Listen for canvas clear
    socket.on('canvas-cleared', () => {
        allStrokes = [];
        redrawCanvas();
        updateUndoRedoButtons();
    });

    socket.on('disconnect', () => {
        console.log('✗ Disconnected from server');
        isSocketConnected = false;
    });

    socket.on('error', (error) => {
        console.error('Socket error:', error);
    });
}

// Draw remote user's stroke in real-time
function drawRemotePoint(data) {
    const { x, y, color, width, tool, strokeId } = data;
    if (x === undefined || y === undefined) return;

    // Set drawing style for remote user
    if (tool === 'eraser') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = color || '#000000';
    }

    ctx.lineWidth = width || 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Initialize stroke buffer if needed
    if (!remoteDrawBuffer[strokeId]) {
        remoteDrawBuffer[strokeId] = { lastX: x, lastY: y, tool, color, width };
    }

    const prev = remoteDrawBuffer[strokeId];
    ctx.beginPath();
    ctx.moveTo(prev.lastX, prev.lastY);
    ctx.lineTo(x, y);
    ctx.stroke();

    remoteDrawBuffer[strokeId].lastX = x;
    remoteDrawBuffer[strokeId].lastY = y;

    // Reset composite
    ctx.globalCompositeOperation = 'source-over';
}

// =======================
// DRAWING OPERATIONS
// =======================

function performUndo() {
    if (!isSocketConnected) return;
    // ask server to undo last action performed by this user
    socket.emit('perform-undo', { roomId: boardId });
}

function performRedo() {
    if (!isSocketConnected) return;
    // ask server to redo last undone action performed by this user
    socket.emit('perform-redo', { roomId: boardId });
}

function updateUndoRedoButtons() {
    const undoBtn = document.getElementById('btn-undo');
    const redoBtn = document.getElementById('btn-redo');

    if (actionHistory && actionHistory.length > 0) {
        const canUndo = actionHistory.some(a => a.userId === userId && !a.undone);
        const canRedo = actionHistory.some(a => a.userId === userId && a.undone);

        if (undoBtn) {
            undoBtn.disabled = !canUndo;
            undoBtn.style.opacity = !canUndo ? '0.5' : '1';
        }

        if (redoBtn) {
            redoBtn.disabled = !canRedo;
            redoBtn.style.opacity = !canRedo ? '0.5' : '1';
        }
        return;
    }

    // Fallback: disable until server history arrives
    if (undoBtn) {
        undoBtn.disabled = true;
        undoBtn.style.opacity = '0.5';
    }
    if (redoBtn) {
        redoBtn.disabled = true;
        redoBtn.style.opacity = '0.5';
    }
}

// =======================
// MOUSE EVENTS
// =======================

canvas.addEventListener('mousedown', (e) => {
    if (isDrawing) return;
    
    isDrawing = true;
    
    const rect = canvas.getBoundingClientRect();
    lastX = e.clientX - rect.left;
    lastY = e.clientY - rect.top;
    currentStrokePoints = [{ x: lastX, y: lastY }];
    currentStrokeId = Date.now() + Math.random().toString(36); // Unique stroke ID
    
}, false);

canvas.addEventListener('mousemove', (e) => {
    if (!isDrawing) return;
    
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    // Add point to current stroke
    currentStrokePoints.push({ x, y });
    
    // Draw the line segment locally
    if (currentTool === 'eraser') {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
    } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = currentColor;
    }
    
    ctx.lineWidth = currentWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(x, y);
    ctx.stroke();
    
    ctx.globalCompositeOperation = 'source-over';
    
    lastX = x;
    lastY = y;
    
    // Emit draw event to server for real-time sync to other users
    if (isSocketConnected) {
        socket.emit('draw', {
            roomId: boardId,
            x: x,
            y: y,
            color: currentColor,
            width: currentWidth,
            tool: currentTool,
            strokeId: currentStrokeId
        });
    }
    
}, false);

canvas.addEventListener('mouseup', (e) => {
    if (!isDrawing) return;
    isDrawing = false;
    
    // Save complete stroke to history
    if (currentStrokePoints.length > 0) {
        const stroke = {
            points: currentStrokePoints,
            color: currentColor,
            width: currentWidth,
            tool: currentTool,
            strokeId: currentStrokeId,
            userId: userId,
            timestamp: Date.now()
        };
        
        allStrokes.push(stroke);
        currentStrokePoints = [];
        
        // Emit stroke completion to server for persistence
        if (isSocketConnected) {
            socket.emit('save-stroke', {
                roomId: boardId,
                path: stroke
            });
        }
        
        triggerAutosave();
    }
    
}, false);

canvas.addEventListener('mouseleave', () => {
    if (isDrawing) {
        isDrawing = false;
        // Save stroke even if mouse left canvas
        if (currentStrokePoints.length > 0) {
            const stroke = {
                points: currentStrokePoints,
                color: currentColor,
                width: currentWidth,
                tool: currentTool,
                strokeId: currentStrokeId,
                userId: userId,
                timestamp: Date.now()
            };
            allStrokes.push(stroke);
            currentStrokePoints = [];
            
            if (isSocketConnected) {
                socket.emit('save-stroke', {
                    roomId: boardId,
                    path: stroke
                });
            }
            
            triggerAutosave();
        }
    }
}, false);

// =======================
// TOUCH SUPPORT
// =======================

canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const touch = e.touches[0];
    const mouseEvent = new MouseEvent('mousedown', {
        clientX: touch.clientX,
        clientY: touch.clientY
    });
    canvas.dispatchEvent(mouseEvent);
}, false);

canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const touch = e.touches[0];
    const mouseEvent = new MouseEvent('mousemove', {
        clientX: touch.clientX,
        clientY: touch.clientY
    });
    canvas.dispatchEvent(mouseEvent);
}, false);

canvas.addEventListener('touchend', (e) => {
    e.preventDefault();
    const mouseEvent = new MouseEvent('mouseup', {});
    canvas.dispatchEvent(mouseEvent);
}, false);

// =======================
// TOOL SWITCHING
// =======================

function setToolPencil() {
    currentTool = 'pencil';
    ctx.globalCompositeOperation = 'source-over';
    canvas.style.cursor = 'crosshair';
    updateToolButtons();
    closePanels();
    const pencilPanel = document.getElementById('pencil-panel');
    if (pencilPanel) pencilPanel.classList.add('visible');
}

function setToolEraser() {
    currentTool = 'eraser';
    canvas.style.cursor = 'grab';
    updateToolButtons();
    closePanels();
    const eraserPanel = document.getElementById('eraser-panel');
    if (eraserPanel) eraserPanel.classList.add('visible');
}

function updateToolButtons() {
    document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
        btn.classList.remove('active');
    });
    document.querySelector(`[data-tool="${currentTool}"]`).classList.add('active');
}

// =======================
// TOOL PANELS
// =======================

function closePanels() {
    document.querySelectorAll('.tool-panel').forEach(panel => {
        panel.classList.remove('visible');
    });
}

function setColor(color) {
    currentColor = color;
    const preview = document.getElementById('pencil-preview');
    if (preview) preview.style.background = color;
}

function setBrushSize(size) {
    currentWidth = parseInt(size);
    const display = document.getElementById('pencil-size-display');
    if (display) display.textContent = size;
    const preview = document.getElementById('pencil-preview');
    if (preview) preview.style.width = (size * 2) + 'px';
}

function setEraserSize(size) {
    currentWidth = parseInt(size);
    const display = document.getElementById('eraser-size-display');
    if (display) display.textContent = size;
    const preview = document.getElementById('eraser-preview');
    if (preview) {
        preview.style.width = size + 'px';
        preview.style.height = size + 'px';
    }
}

// =======================
// AUTO-SAVE & PERSISTENCE
// =======================

function triggerAutosave() {
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
        performAutosave();
    }, AUTOSAVE_DELAY);
}

async function performAutosave() {
    if (saveInProgress || allStrokes.length === 0) return;
    
    saveInProgress = true;
    
    try {
        // Generate thumbnail from current canvas
        const thumbnail = canvas.toDataURL('image/png');
        
        // Send all stroke data to server
        const res = await fetch(`/api/boards/${boardId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-auth-token': token
            },
            body: JSON.stringify({
                data: {
                    // Prefer persisting server-authoritative actions when available
                    actions: (actionHistory && actionHistory.length > 0) ? actionHistory : undefined,
                    paths: allStrokes
                },
                previewThumbnail: thumbnail
            })
        });
        
        if (res.ok) {
            console.log('✓ Board auto-saved:', allStrokes.length, 'strokes');
        } else {
            console.warn('Auto-save failed:', res.status);
        }
    } catch (err) {
        console.error('Auto-save error:', err);
    } finally {
        saveInProgress = false;
    }
}

async function loadBoardData() {
    try {
        const res = await fetch(`/api/boards/${boardId}`, {
            headers: { 'x-auth-token': token }
        });
        
        if (!res.ok) {
            console.error('Failed to load board:', res.status);
            if (window.Modal && window.Modal.toast) {
                Modal.toast('Failed to load board', 'error');
            }
            return;
        }
        
        boardData = await res.json();
        
        // Set board title
        const titleElement = document.getElementById('board-title');
        if (titleElement) {
            titleElement.textContent = boardData.title || 'Untitled Project';
        }
        
        // Restore canvas from saved data
        if (boardData.data) {
            if (boardData.data.actions && boardData.data.actions.length > 0) {
                actionHistory = boardData.data.actions;
            }
            if (boardData.data.paths && boardData.data.paths.length > 0) {
                allStrokes = boardData.data.paths;
                redrawCanvas();
                console.log('✓ Restored', allStrokes.length, 'strokes from database');
            } else {
                console.log('✓ New board loaded (no previous strokes)');
            }
        }
        
        updateUndoRedoButtons();
    } catch (err) {
        console.error('Error loading board:', err);
        if (window.Modal && window.Modal.toast) {
            Modal.toast('Error loading board', 'error');
        }
    }
}

// =======================
// DELETE BOARD
// =======================

async function deleteBoard() {
    if (!window.Modal) return;
    
    const confirmed = await Modal.confirm('Delete this board? This cannot be undone.');
    if (!confirmed) return;

    try {
        const res = await fetch(`/api/boards/${boardId}`, {
            method: 'DELETE',
            headers: { 'x-auth-token': token }
        });

        if (res.ok) {
            Modal.toast('Board deleted', 'success');
            setTimeout(() => window.location.href = 'dashboard.html', 500);
        } else {
            Modal.toast('Failed to delete board', 'error');
        }
    } catch (err) {
        Modal.toast('Error deleting board', 'error');
    }
}

// =======================
// INITIALIZATION
// =======================

document.addEventListener('DOMContentLoaded', () => {
    loadBoardData();
    initializeSocket();
    updateUndoRedoButtons();
    
    // Set default tool
    setToolPencil();

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
            e.preventDefault();
            performUndo();
        }
        if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) {
            e.preventDefault();
            performRedo();
        }
        if (e.key === 'p' || e.key === 'P') {
            e.preventDefault();
            setToolPencil();
        }
        if (e.key === 'e' || e.key === 'E') {
            e.preventDefault();
            setToolEraser();
        }
    });

    console.log('✓ Whiteboard initialized');
});

// Handle page unload - save any pending changes
window.addEventListener('beforeunload', () => {
    performAutosave();
});

// Expose functions to HTML onclick handlers
window.undo = performUndo;
window.redo = performRedo;
window.setToolPencil = setToolPencil;
window.setToolEraser = setToolEraser;
window.setColor = setColor;
window.setBrushSize = setBrushSize;
window.setEraserSize = setEraserSize;
window.deleteBoard = deleteBoard;
