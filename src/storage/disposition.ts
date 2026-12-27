const INLINE = /^(?:image\/(?!svg)[\w.-]+|(?:audio|video)\/[\w.-]+|application\/pdf|text\/plain)$/i;
const ATTACHMENT = /^attachment(?:;|$)/i;

/** Makes browsers download anything that could run code on the domain it is served from, such as HTML and SVG. */
export const dispositionFor = (mimetype: string, configured?: string): string | undefined =>
  INLINE.test(mimetype) || ATTACHMENT.test(configured ?? '') ? configured : 'attachment';
