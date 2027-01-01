<?php

// Copy this file to config.php and enter your database settings.
$connection = new mysqli('127.0.0.1', 'your_user', 'your_password', 'your_database');
$connection->set_charset('utf8mb4');

AstraGrid::configure(theme: 'dark', language: 'en');

return $connection;
