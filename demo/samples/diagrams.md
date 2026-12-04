# Diagrams

A fenced block of Mermaid code is drawn as a diagram while the cursor is elsewhere. Click a diagram, or move the cursor onto it, to edit its source, which is shown beside the diagram, or above it when there isn't room for both:

```mermaid
flowchart LR
    A[Write the draft] --> B{Ready?}
    B -->|Yes| C[Send it]
    B -->|No| D[Revise it]
    D --> B
```

A sequence diagram:

```mermaid
sequenceDiagram
    participant Editor
    participant Host
    Editor->>Host: edit, at version 4
    Host-->>Editor: confirm version 5
    Note over Editor,Host: The host owns the document.
```

A state diagram:

```mermaid
stateDiagram-v2
    [*] --> Unstaged
    Unstaged --> Staged: Stage
    Staged --> Unstaged: Unstage
    Staged --> [*]: Commit
```

A pie chart:

```mermaid
pie title Where the time went
    "Drafting" : 45
    "Revising" : 35
    "Proofing" : 20
```

A block with a mistake in it shows what Mermaid made of it:

```mermaid
flowchart LR
    A --> 
```

Text after the diagrams.
