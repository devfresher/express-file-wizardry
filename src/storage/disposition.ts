/** Types a browser may run as a page or script when opened directly from storage: HTML, SVG, XML and JavaScript. */
const ACTIVE = /(?:html|[+/]xml|[/-]xsl|[/-]xslt|script)$/i;

/** Makes a browser download a file that could otherwise run code on the domain it is served from. */
export const dispositionFor = (mimetype: string): 'attachment' | undefined =>
  ACTIVE.test(mimetype) ? 'attachment' : undefined;
