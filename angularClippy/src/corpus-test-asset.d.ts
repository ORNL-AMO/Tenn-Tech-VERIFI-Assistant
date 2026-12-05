// The test builder imports these Markdown files as text using the loader attribute.
declare module '*.md' {
  const markdown: string;
  export default markdown;
}
