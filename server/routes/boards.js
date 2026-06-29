const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const Board = require('../models/Board');

// @route   POST api/boards
// @desc    Create a new board
// @access  Private
router.post('/', auth, async (req, res) => {
    try {
        const newBoard = new Board({
            title: req.body.title,
            owner: req.user.id
        });

        const board = await newBoard.save();
        res.json(board);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

// @route   GET api/boards
// @desc    Get all boards for current user
// @access  Private
router.get('/', auth, async (req, res) => {
    try {
        const boards = await Board.find({ owner: req.user.id }).sort({ createdAt: -1 });
        res.json(boards);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

// @route   GET api/boards/:id
// @desc    Get board by ID
// @access  Private
router.get('/:id', auth, async (req, res) => {
    try {
        const board = await Board.findById(req.params.id);

        if (!board) {
            return res.status(404).json({ msg: 'Board not found' });
        }

        // Check user authorization - owner or shared access
        if (board.owner.toString() !== req.user.id) {
            return res.status(401).json({ msg: 'User not authorized' });
        }

        res.json(board);
    } catch (err) {
        console.error(err.message);
        if (err.kind === 'ObjectId') {
            return res.status(404).json({ msg: 'Board not found' });
        }
        res.status(500).send('Server Error');
    }
});

// @route   PUT api/boards/:id
// @desc    Update board (save state)
// @access  Private
router.put('/:id', auth, async (req, res) => {
    try {
        let board = await Board.findById(req.params.id);

        if (!board) {
            return res.status(404).json({ msg: 'Board not found' });
        }

        if (board.owner.toString() !== req.user.id) {
            return res.status(401).json({ msg: 'User not authorized' });
        }

        if (req.body.title) board.title = req.body.title;
        if (req.body.data) board.data = req.body.data;
        if (req.body.previewThumbnail) board.previewThumbnail = req.body.previewThumbnail;

        board.lastSavedAt = new Date();

        await board.save();
        
        res.json({
            _id: board._id,
            title: board.title,
            lastSavedAt: board.lastSavedAt,
            msg: 'Board saved successfully'
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server Error', error: err.message });
    }
});

// @route   DELETE api/boards/:id
// @desc    Delete board
// @access  Private
router.delete('/:id', auth, async (req, res) => {
    try {
        const board = await Board.findById(req.params.id);

        if (!board) {
            return res.status(404).json({ msg: 'Board not found' });
        }

        // Check user authorization (Only owner can delete)
        if (board.owner.toString() !== req.user.id) {
            return res.status(401).json({ msg: 'User not authorized' });
        }

        await board.deleteOne();
        res.json({ msg: 'Board removed' });
    } catch (err) {
        console.error(err.message);
        if (err.kind === 'ObjectId') {
            return res.status(404).json({ msg: 'Board not found' });
        }
        res.status(500).send('Server Error');
    }
});

module.exports = router;
