
import { Router } from 'express';
import { FileService } from '../services/file.service.js';

export function createFileRoutes(fileService: FileService) {
    const router = Router();

    // Save a text file
    router.post('/', async (req, res) => {
        try {
            const { filename, content } = req.body;

            if (
                typeof filename !== 'string' ||
                typeof content !== 'string'
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Filename and content are required.'
                });
            }

            await fileService.writeTextFile(filename, content);

            return res.json({
                success: true,
                message: 'File saved successfully.',
                filename
            });

        } catch (error) {
            console.error(error);

            return res.status(400).json({
                success: false,
                message: 'Unable to save file.'
            });
        }
    });

    // Read a text file
    router.get('/:filename', async (req, res) => {
        try {
            const content = await fileService.readTextFile(
                req.params.filename
            );

            return res.json({
                success: true,
                content
            });

        } catch (error) {
            return res.status(404).json({
                success: false,
                message: 'File not found or cannot be read.'
            });
        }
    });

    return router;
}
