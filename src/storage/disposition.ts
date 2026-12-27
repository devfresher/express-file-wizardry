/** Types a browser shows without running anything on the page's domain. SVG is an image that can. */
const INLINE = /^(?:image\/(?!svg)[\w.-]+|(?:audio|video)\/[\w.-]+|application\/pdf|text\/plain)$/i;

/**
 * Makes a browser download every other file, because it could otherwise run code on the domain it is
 * served from. `configured` is the app's own setting, which may name the download.
 */
export const dispositionFor = (mimetype: string, configured?: string): string | undefined =>
  INLINE.test(mimetype) || /^attachment(?:;|$)/i.test(configured ?? '') ? configured : 'attachment';
