// The test builder loads the reviewed corpus and golden questions as Markdown text.
declare module '*.md' {
  const markdown: string;
  export default markdown;
}
