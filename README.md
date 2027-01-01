# AstraGrid for PHP and MySQL

AstraGrid turns the results of a MySQL query into an interactive table on a PHP page. Users can search across pages, sort and resize columns, edit rows inline, and export all matching rows to Excel or PDF.

**Release candidate 1.0.0-rc.8** · PHP 8.4, 8.5 and 8.6

## Try the examples

[Open the interactive guide](https://makafre.github.io/astragrid/) to try the grid with sample data. The guide also works offline. Download the repository, extract it and open `docs/index.html` in a browser. The 60 examples run without a web server or a database.

## Install AstraGrid

1. Copy the `astragrid/` folder to `assets/astragrid/` on your site.
2. Copy `config.sample.php` to `config.php` inside that folder. Update the connection details or return your site's open `mysqli` connection. Keep `config.php` out of version control.
3. Follow [Create your first grid](https://makafre.github.io/astragrid/reference/start.html) for the sample table and complete PHP page.

AstraGrid uses PHP sessions, `mysqli` and `mysqlnd`. For inline editing, you also need Sodium and a transactional table with a unique `AUTO_INCREMENT` key.

## Display a grid

Load AstraGrid before sending HTML. This example uses the sample products table from the guide.

```php
<?php
require_once __DIR__ . '/assets/astragrid/AstraGrid.php';

$sql = 'SELECT id, name, category, quantity FROM products ORDER BY name';
$grid = new AstraGrid($sql, 'id', 'products');
$grid->hide('id');
?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Products</title>
    <?php AstraGrid::assets('/assets/astragrid'); ?>
</head>
<body>
    <?php $grid->display(); ?>
</body>
</html>
```

The first rows arrive with the page. Searching, sorting and paging update only the grid.

Third-party license notices are in [astragrid/vendor/LICENSES.txt](astragrid/vendor/LICENSES.txt).
