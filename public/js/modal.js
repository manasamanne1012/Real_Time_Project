const Modal = {
    toastContainer: null,

    init() {
        if (!document.querySelector('.custom-toast-container')) {
            this.toastContainer = document.createElement('div');
            this.toastContainer.className = 'custom-toast-container';
            document.body.appendChild(this.toastContainer);
        } else {
            this.toastContainer = document.querySelector('.custom-toast-container');
        }

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const activeOverlay = document.querySelector('.custom-modal-overlay.active');
                if (activeOverlay) this.closeModal(activeOverlay);
            }
        });
    },

    toast(message, type = 'info', duration = 3000) {
        this.init();

        const toast = document.createElement('div');
        toast.className = `custom-toast ${type}`;

        let iconClass = 'fa-solid fa-circle-info';
        if (type === 'success') iconClass = 'fa-solid fa-circle-check';
        if (type === 'error') iconClass = 'fa-solid fa-circle-exclamation';
        if (type === 'warning') iconClass = 'fa-solid fa-triangle-exclamation';

        toast.innerHTML = `
            <i class="${iconClass}"></i>
            <span>${message}</span>
        `;

        this.toastContainer.appendChild(toast);

        setTimeout(() => {
            toast.classList.add('closing');
            toast.addEventListener('transitionend', () => toast.remove());
        }, duration);
    },

    alert(message) {
        return new Promise((resolve) => {
            const { overlay, modal } = this.createModalStructure();

            modal.innerHTML = `
                <div class="custom-modal-title">Notice</div>
                <div class="custom-modal-message">${message}</div>
                <div class="custom-modal-actions">
                    <button class="custom-modal-btn primary">OK</button>
                </div>
            `;

            document.body.appendChild(overlay);
            requestAnimationFrame(() => overlay.classList.add('active'));

            const okBtn = modal.querySelector('.primary');
            okBtn.focus();

            const close = () => {
                this.closeModal(overlay, () => resolve());
            };

            okBtn.addEventListener('click', close);
        });
    },

    confirm(message) {
        return new Promise((resolve) => {
            const { overlay, modal } = this.createModalStructure();

            modal.innerHTML = `
                <div class="custom-modal-title">Confirm Action</div>
                <div class="custom-modal-message">${message}</div>
                <div class="custom-modal-actions">
                    <button class="custom-modal-btn secondary">Cancel</button>
                    <button class="custom-modal-btn danger">Confirm</button>
                </div>
            `;

            document.body.appendChild(overlay);
            requestAnimationFrame(() => overlay.classList.add('active'));

            const cancelBtn = modal.querySelector('.secondary');
            const confirmBtn = modal.querySelector('.danger');
            confirmBtn.focus();

            const handleOutcome = (result) => {
                this.closeModal(overlay, () => resolve(result));
            };

            cancelBtn.addEventListener('click', () => handleOutcome(false));
            confirmBtn.addEventListener('click', () => handleOutcome(true));
        });
    },

    prompt(message, defaultValue = '') {
        return new Promise((resolve) => {
            const { overlay, modal } = this.createModalStructure();

            modal.innerHTML = `
                <div class="custom-modal-title">${message}</div>
                <input type="text" class="custom-modal-input" value="${defaultValue}" placeholder="Enter value...">
                <div class="custom-modal-actions">
                    <button class="custom-modal-btn secondary">Cancel</button>
                    <button class="custom-modal-btn primary">OK</button>
                </div>
            `;

            document.body.appendChild(overlay);
            requestAnimationFrame(() => overlay.classList.add('active'));

            const input = modal.querySelector('input');
            const cancelBtn = modal.querySelector('.secondary');
            const okBtn = modal.querySelector('.primary');

            input.focus();
            input.select();

            const handleOutcome = (value) => {
                this.closeModal(overlay, () => resolve(value));
            };

            cancelBtn.addEventListener('click', () => handleOutcome(null));
            okBtn.addEventListener('click', () => handleOutcome(input.value));
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') handleOutcome(input.value);
            });
        });
    },

    createModalStructure() {
        const overlay = document.createElement('div');
        overlay.className = 'custom-modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'custom-modal';

        overlay.appendChild(modal);
        return { overlay, modal };
    },

    closeModal(overlay, callback) {
        overlay.classList.remove('active');
        overlay.addEventListener('transitionend', () => {
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
            if (callback) callback();
        });
    }
};

window.Modal = Modal;
// alias removed: use `Modal.toast()` directly
