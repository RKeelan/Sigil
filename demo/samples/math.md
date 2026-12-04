# Math

Math is typeset by KaTeX while the cursor is elsewhere, and its source is shown when the cursor is on it. Inline math is written between `` $` `` and `` `$ ``: the roots of $`ax^2 + bx + c = 0`$ are given by the quadratic formula, and the angle $`\theta`$ is in radians.

Single dollar signs are left to notes: $Editor check this$ is a note, and so is $Editor set x = 5 here$. A price such as $20, or $5 and $10, is plain text.

The quadratic formula, as display math between lines of `$$`:

$$
x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
$$

Display math on a line of its own:

$$\left( \sum_{k=1}^n a_k b_k \right)^2 \leq \left( \sum_{k=1}^n a_k^2 \right) \left( \sum_{k=1}^n b_k^2 \right)$$

A fenced block of `math`, as GitHub also writes it:

```math
\begin{aligned}
\nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} \\
\nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
\end{aligned}
```

| Constant | Value |
| --- | --- |
| $`\pi`$ | 3.14159 |
| $`e`$ | 2.71828 |
| $`\varphi`$ | $`\frac{1 + \sqrt{5}}{2}`$ |

TeX that KaTeX can't typeset is shown with its message, inline as $`\frac{1}{`$ and in a block:

$$
\undefinedcommand{x}
$$
