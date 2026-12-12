import { frontPageEn } from './en.js';
import { frontPageZh } from './zh.js';
import { pictureOfTheDay } from './potd.js';

export async function frontpage() {
    console.log(`Fetching front page data...`);
    await frontPageEn();
    await frontPageZh();
    await pictureOfTheDay();
}