import Link from "next/link";
import { formatDay } from "../format/date";
import type { TreeNode } from "../services";

function Node({ node, currentId }: { node: TreeNode; currentId: string }) {
  const here = node.id === currentId;
  return (
    <li>
      <div className={here ? "tree-node is-here" : "tree-node"}>
        <Link href={`/recipes/${node.id}`} aria-current={here ? "true" : undefined}>
          {node.name}
        </Link>
        {here ? <span className="badge">this recipe</span> : null}
        {node.updateAvailable ? <span className="badge is-update">Update available</span> : null}
        <span className="muted tree-meta">
          Started by <em>{node.madeBy}</em> on {formatDay(node.createdAt)} · {node.versions} {node.versions === 1 ? "version" : "versions"}
          {node.madeFromVersion !== null ? ` · made from version ${node.madeFromVersion}` : ""}
        </span>
      </div>
      {node.children.length > 0 ? (
        <ul>
          {node.children.map((child) => (
            <Node key={child.id} node={child} currentId={currentId} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * A recipe family as nested lists (web-ui R6): screen readers announce how deep each recipe is, and every recipe is a
 * link. The dashed line down the side is where each generation is stitched on.
 */
export function FamilyTree({ root, currentId }: { root: TreeNode; currentId: string }) {
  return (
    <ul className="tree">
      <Node node={root} currentId={currentId} />
    </ul>
  );
}
