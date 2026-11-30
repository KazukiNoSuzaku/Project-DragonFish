// A unified diff with added/removed lines coloured.

export function Diff({ diff, maxLines = 60 }: { diff: string; maxLines?: number }) {
  const lines = diff.split("\n").filter((l) => !l.startsWith("---") && !l.startsWith("+++"));
  const shown = lines.slice(0, maxLines);
  return (
    <pre className="diff">
      {shown.map((line, i) => {
        const cls = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : line.startsWith("@@") ? "hunk" : "";
        return (
          <div key={i} className={`diff-line ${cls}`}>
            {line || " "}
          </div>
        );
      })}
      {lines.length > maxLines && <div className="diff-line hunk">… {lines.length - maxLines} more lines</div>}
    </pre>
  );
}
