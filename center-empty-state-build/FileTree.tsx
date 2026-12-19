import React, { useState } from 'react';
import './file-tree.css';

// A real, working file tree (not the registry demo's static mock): expand/collapse folders, click a
// file to select it. Icons are monochrome black (iconStyle="colored" in the original turns the folder/
// file icon teal — this is the same structure with that color forced to black instead).

function ChevronIcon({ open }) {
  return (
    <svg className={`hft-chevron${open ? ' is-open' : ''}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

function FolderIcon({ open }) {
  return open ? (
    <svg className="hft-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3Z" />
      <path d="M3 9h18l-1.4 9.2A2 2 0 0 1 17.63 20H6.37a2 2 0 0 1-1.97-1.8Z" />
    </svg>
  ) : (
    <svg className="hft-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg className="hft-icon hft-icon--file" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" />
      <path d="M14 2v5h5" />
    </svg>
  );
}

function collectInitialExpanded(tree, selectedId, defaultExpandedDepth) {
  const expanded = new Set();
  const walk = (nodes, path, depth, ancestors) => {
    for (const node of nodes) {
      const nodePath = `${path}/${node.name}`;
      if (Array.isArray(node.children)) {
        if (depth < defaultExpandedDepth) expanded.add(nodePath);
        walk(node.children, nodePath, depth + 1, [...ancestors, nodePath]);
      } else if (node.id === selectedId) {
        ancestors.forEach((a) => expanded.add(a));
      }
    }
  };
  walk(tree, '', 0, []);
  return expanded;
}

function TreeNode({ node, path, depth, selectedId, onSelect, expandedPaths, toggleExpanded }) {
  const isFolder = Array.isArray(node.children);
  const indent = 10 + depth * 14;

  if (isFolder) {
    const open = expandedPaths.has(path);
    return (
      <div className="hft-folder">
        <button
          type="button"
          className="hft-row hft-row--folder"
          style={{ paddingLeft: `${indent}px` }}
          onClick={() => toggleExpanded(path)}
          aria-expanded={open}
        >
          <ChevronIcon open={open} />
          <FolderIcon open={open} />
          <span className="hft-name">{node.name}</span>
        </button>
        {open && (
          <div className="hft-children" role="group">
            {node.children.map((child, index) => (
              <TreeNode
                key={child.id ?? `${child.name}-${index}`}
                node={child}
                path={`${path}/${child.name}`}
                depth={depth + 1}
                selectedId={selectedId}
                onSelect={onSelect}
                expandedPaths={expandedPaths}
                toggleExpanded={toggleExpanded}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const isSelected = node.id === selectedId;
  return (
    <button
      type="button"
      className={`hft-row hft-row--file${isSelected ? ' is-selected' : ''}`}
      style={{ paddingLeft: `${indent + 18}px` }}
      onClick={() => onSelect(node.id)}
      aria-current={isSelected ? 'true' : undefined}
    >
      <FileIcon />
      <span className="hft-name">{node.name}</span>
    </button>
  );
}

export default function FileTree({ tree, selectedId, onSelect, defaultExpandedDepth = 1 }) {
  const [expandedPaths, setExpandedPaths] = useState(() => collectInitialExpanded(tree, selectedId, defaultExpandedDepth));

  function toggleExpanded(path) {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }

  return (
    <div className="hft-tree" role="tree">
      {tree.map((node, index) => (
        <TreeNode
          key={node.id ?? `${node.name}-${index}`}
          node={node}
          path={`/${node.name}`}
          depth={0}
          selectedId={selectedId}
          onSelect={onSelect}
          expandedPaths={expandedPaths}
          toggleExpanded={toggleExpanded}
        />
      ))}
    </div>
  );
}
