
import express from 'express';
import cors from 'cors';
import fs from 'node:fs/promises';
import path from 'node:path';

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

const DATA_DIR = path.resolve('data');

// Ensure data directory exists
await fs.mkdir(DATA_DIR, { recursive: true });

// Write data to disk
app.post('/api/files', async (req, res) => {
    try {
        const { filename, content } = req.body;

        if (
            typeof filename !== 'string' ||
            !/^[a-zA-Z0-9_-]+\.json$/.test(filename) ||
            typeof content !== 'string'
        ) {
            return res.status(400).json({
                error: 'Invalid filename or content'
            });
        }

        const filePath = path.join(DATA_DIR, filename);

        await fs.writeFile(filePath, content, 'utf8');

        return res.json({
            success: true,
            message: 'File successfully saved!'
        });

    } catch (error) {
        console.error(error);

        return res.status(500).json({
            error: 'Could not write file'
        });
    }
});

app.listen(PORT, () => {
    console.log(`Backend running on http://localhost:${PORT}`);
});
