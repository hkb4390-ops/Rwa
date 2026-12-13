/**
 * Default Thumbnail Configuration
 * ---------------------------------------------------------------------------
 * Apni default thumbnail image ko `/public/` folder mein upload karein
 * (example: `/public/default-thumbnail.jpg`)
 * aur neeche `DEFAULT_THUMBNAIL_URL` me uska path set karein:
 *
 *   export const DEFAULT_THUMBNAIL_URL = '/default-thumbnail.jpg';
 *
 * Jab bhi kisi batch, live class, ya video ka thumbnail missing hoga ya
 * load nahi hoga, automatically yeh default thumbnail image show hogi.
 */
export const DEFAULT_THUMBNAIL_URL = '/default-thumbnail.jpg';
