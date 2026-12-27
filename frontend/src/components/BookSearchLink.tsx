interface BookSearchLinkProps {
  /** The text searched for when the button is used (an author, a publisher, a tag). */
  text: string;
  /** What is shown; defaults to the text. */
  label?: string;
  /** Given: the text is a button that searches the books page. Otherwise it is plain text. */
  onSearch?: (text: string) => void;
  className?: string;
}

export function BookSearchLink({ text, label = text, onSearch, className = "" }: BookSearchLinkProps) {
  if (!onSearch) return <span className={className}>{label}</span>;
  return (
    <button
      type="button"
      onClick={() => onSearch(text)}
      className={`cursor-pointer text-left underline-offset-2 hover:underline ${className}`}
    >
      {label}
    </button>
  );
}
