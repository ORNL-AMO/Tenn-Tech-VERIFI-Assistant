
import fs from 'node:fs/promises';
import path from 'node:path';

const STORAGE_DIR = path.resolve(process.cwd(), 'storage');

export class FileService {

    async initialize(): Promise<void> {
        await fs.mkdir(STORAGE_DIR, { recursive: true });
    }

    async writeTextFile(
        filename: string,
        content: string
    ): Promise<void> {

        // Only allow simple .txt filenames
        if (!/^[a-zA-Z0-9_-]+\.txt$/.test(filename)) {
            throw new Error('Invalid filename');
        }

        const filePath = path.join(STORAGE_DIR, filename);

        await fs.writeFile(filePath, content, {
            encoding: 'utf8',
            flag: 'a'
        });
    }

    async readTextFile(filename: string): Promise<string> {

        if (!/^[a-zA-Z0-9_-]+\.txt$/.test(filename)) {
            throw new Error('Invalid filename');
        }

        const filePath = path.join(STORAGE_DIR, filename);

        return await fs.readFile(filePath, 'utf8');
    }
}
