# Code

Inline `code` sits in the text. A fenced block shows the language its opening fence names, and its closing fence only while the cursor is in the block:

```ts
export function greet(name: string): string {
  return `Hello, ${name}!`;
}
```

A fence with no language is hidden as well:

```
plain text
    with its indentation kept
```

Tildes work as well, and can hold backticks:

~~~md
```js
console.log("nested");
```
~~~

An indented block needs no fence:

    four spaces
    make this code

A long line in a block wraps like any other text:

```sh
curl --silent --show-error --location --header "Accept: application/json" --header "User-Agent: demo" https://example.com/api/v1/things?limit=100&offset=200&sort=name
```

A block can choose its own layout with a `wrap=` word after its language. This one says `wrap=none`, so its lines stay on one row each, and the block scrolls sideways within itself: drag its scroll bar, turn the mouse wheel with Shift held or swipe sideways over it, or move the cursor past its edge. Point at the block, or put the cursor in it, and a Wrap button appears at its top right. Its menu sets the word: Margin wraps at the column's edge, Window lets the block grow to the edge of the window, None never wraps, and Default takes the word out, so the block follows the Code wrap setting above:

```sh wrap=none
curl --silent --show-error --location --header "Accept: application/json" --header "User-Agent: demo" --header "Authorization: Bearer $TOKEN" --output things.json https://example.com/api/v1/things?limit=100&offset=200&sort=name
jq --raw-output '.things[] | [.id, .name, .created_at] | @tsv' things.json
```

- A block inside a list item:

  ```py
  def f(x):
      return x * 2
  ```

> A block inside a quote:
>
> ```json
> { "quoted": true }
> ```

Tabs	are	four	spaces	apart.
