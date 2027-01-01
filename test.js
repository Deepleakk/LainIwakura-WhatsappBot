import { searchVideos } from './tiktok-searchvideos.js';

const result = await searchVideos('ambatukam');
console.log(JSON.stringify(result, null, 2));
