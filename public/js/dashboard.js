const API_URL = '/api/boards';
const token = localStorage.getItem('token');
const user = JSON.parse(localStorage.getItem('user'));

if (!token) window.location.href = 'login.html';

document.getElementById('user-display').textContent = user ? user.username : 'User';

async function fetchBoards() {
    try {
        const res = await fetch(API_URL, {
            headers: { 'x-auth-token': token }
        });
        const boards = await res.json();
        const grid = document.getElementById('boards-grid');
        grid.innerHTML = '';

        boards.forEach(board => {
            const card = document.createElement('div');
            card.className = 'board-card';
            card.onclick = () => window.location.href = `board.html?id=${board._id}`;

            const lastSaved = board.lastSavedAt ? new Date(board.lastSavedAt).toLocaleDateString() : new Date(board.createdAt).toLocaleDateString();

            // Show saved thumbnail if available, otherwise placeholder
            const thumbnail = board.previewThumbnail;
            const previewHtml = thumbnail
                ? `<img src="${thumbnail}" alt="Preview" style="object-fit: cover; width: 100%; height: 100%;">`
                : `<div class="placeholder">
                    <i class="fa-solid fa-image"></i>
                    <p>Whiteboard</p>
                   </div>`;

            card.innerHTML = `
                <div class="board-preview">
                    ${previewHtml}
                    <div class="board-preview-overlay"></div>
                </div>
                <div class="board-info">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;">
                        <h3 style="margin: 0; flex: 1; font-size: 1rem; font-weight: 600; color: #ffffff;">${board.title}</h3>
                        <button class="btn-icon-small" onclick="event.stopPropagation(); deleteBoard('${board._id}')">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                    <p style="margin: 0; margin-top: 8px; font-size: 0.8rem; color: #9e9e9e;">Saved ${lastSaved}</p>
                </div>
            `;
            grid.appendChild(card);
        });
    } catch {
        Modal.toast('Failed to load boards', 'error');
    }
}

async function createNewBoard() {
    const title = await Modal.prompt('Enter board title:', 'New Project');
    if (!title) return;

    try {
        const res = await fetch(API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-auth-token': token
            },
            body: JSON.stringify({ title })
        });

        const board = await res.json();
        window.location.href = `board.html?id=${board._id}`;
    } catch {
        Modal.toast('Failed to create board', 'error');
    }
}

async function deleteBoard(id) {
    const confirmed = await Modal.confirm('Are you sure you want to delete this board? This cannot be undone.');
    if (!confirmed) return;

    try {
        const res = await fetch(`${API_URL}/${id}`, {
            method: 'DELETE',
            headers: { 'x-auth-token': token }
        });

        if (res.ok) {
            Modal.toast('Board deleted successfully', 'success');
            fetchBoards();
        } else {
            Modal.toast('Failed to delete board', 'error');
        }
    } catch {
        Modal.toast('Error deleting board', 'error');
    }
}

fetchBoards();
