import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

// Claude's notes are markdown (lists, bold, tables). Raw HTML in them is not
// rendered, and links open in a new tab.
const components = {
  a: ({ node: _node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer" />
  ),
  table: ({ node: _node, ...props }) => (
    <div className="md-table">
      <table {...props} />
    </div>
  ),
};

export default function Markdown({ children, className = "" }) {
  return (
    <div className={`markdown ${className}`.trim()}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
