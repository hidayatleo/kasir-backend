const express = require('express');
const cors = require('cors');
const mysql = require('mysql2');
const bcrypt = require('bcryptjs'); // Mengamankan PIN user via Hashing
const jwt = require('jsonwebtoken');   // Membuat token session login

const app = express();

const PORT = process.env.PORT || 5000;
const JWT_SECRET = 'KODE_RAHASIA_SUPER_AMAN_123'; 

app.use(cors());
app.use(express.json());

// 🛠️ PERUBAHAN DI SINI: Konfigurasi Database Fleksibel (Cloud Aiven / Lokal)
const db = mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'db_kasir_dwi',
    port: process.env.DB_PORT || 3306,
    // Baris di bawah ini WAJIB ada agar koneksi terenkripsi SSL ke cloud Aiven berhasil
    ssl: process.env.DB_HOST ? { rejectUnauthorized: false } : false 
});

db.connect((err) => {
    if (err) {
        console.error('Gagal koneksi ke Database:', err);
    } else {
        console.log('Mantap! Berhasil terhubung ke database.');

        // 1. Sinkronisasi Tabel Users dengan kolom 'password' di MySQL kamu
        const createUsersTableQuery = `
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(50) NOT NULL UNIQUE,
                password VARCHAR(255) NOT NULL, 
                nama_lengkap VARCHAR(100) NOT NULL,
                role ENUM('admin', 'kasir') DEFAULT 'kasir',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
        `;

        db.query(createUsersTableQuery, (userErr) => {
            if (userErr) {
                console.error('Gagal membuat tabel users:', userErr);
            } else {
                console.log('Tabel "users" (Sistem PIN) siap digunakan!');
                
                // Jika tabel kosong, buatkan akun demo otomatis
                db.query("SELECT * FROM users", async (checkErr, rows) => {
                    if (!checkErr && rows.length === 0) {
                        const hashedPinAdmin = await bcrypt.hash('123456', 10);
                        const hashedPinKasir = await bcrypt.hash('654321', 10);

                        db.query(
                            "INSERT INTO users (username, password, nama_lengkap, role) VALUES (?, ?, ?, 'admin')",
                            ['admin_toko', hashedPinAdmin, 'Owner Toko']
                        );
                        db.query(
                            "INSERT INTO users (username, password, nama_lengkap, role) VALUES (?, ?, ?, 'kasir')",
                            ['kasir_dwi', hashedPinKasir, 'Dwi Kasir']
                        );
                        
                        console.log('== AKUN DEMO KASIR BERHASIL DIBUAT ==');
                        console.log('1. User: admin_toko | PIN: 123456 (Role: Admin)');
                        console.log('2. User: kasir_dwi   | PIN: 654321 (Role: Kasir)');
                    }
                });
            }
        });

        // 2. Buat Tabel Products
        const createTableQuery = `
            CREATE TABLE IF NOT EXISTS products (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                price INT NOT NULL,
                cost_price INT NOT NULL DEFAULT 0,
                category VARCHAR(100) NOT NULL,
                stock INT NOT NULL,
                image TEXT
            )
        `;

        db.query(createTableQuery, (tableErr) => {
            if (!tableErr) console.log('Tabel "products" siap digunakan!');
        });

        // 3. Buat Tabel Transactions 
        const createTxTableQuery = `
            CREATE TABLE IF NOT EXISTS transactions (
                id VARCHAR(100) PRIMARY KEY,
                date VARCHAR(100) NOT NULL,
                total INT NOT NULL,
                previous_hash TEXT NOT NULL,
                hash TEXT NOT NULL,
                cart_items TEXT NOT NULL
            )
        `;

        db.query(createTxTableQuery, (txErr) => {
            if (!txErr) console.log('🔗 Tabel Blockchain "transactions" siap digunakan!');
        });
    }
});

// ROUTE API LOGIN VIA PIN
app.post('/api/login', (req, res) => {
    const { username, pin } = req.body; 

    if (!username || !pin) {
        return res.status(400).json({ success: false, message: 'Username dan PIN wajib diisi!' });
    }

    db.query("SELECT * FROM users WHERE username = ?", [username], async (err, results) => {
        if (err) return res.status(500).json({ success: false, message: 'Terjadi kesalahan database.' });
        if (results.length === 0) return res.status(401).json({ success: false, message: 'Akun tidak ditemukan!' });

        const user = results[0];

        // Validasi PIN dengan kolom password di database
        const match = await bcrypt.compare(pin, user.password);
        if (!match) {
            return res.status(401).json({ success: false, message: 'PIN yang Anda masukkan salah!' });
        }

        const token = jwt.sign(
            { id: user.id, username: user.username, role: user.role },
            JWT_SECRET,
            { expiresIn: '24h' }
        );

        return res.json({
            success: true,
            message: 'Verifikasi PIN berhasil!',
            token,
            user: {
                id: user.id,
                username: user.username,
                nama_lengkap: user.nama_lengkap,
                role: user.role
            }
        });
    });
});

// ROUTE TRANSAKSI BLOCKCHAIN
app.post('/api/transactions', (req, res) => {
    const { id, date, total, previousHash, hash, cartItems } = req.body;
    db.query("INSERT INTO transactions (id, date, total, previous_hash, hash, cart_items) VALUES (?, ?, ?, ?, ?, ?)", 
    [id, date, total, previousHash, hash, JSON.stringify(cartItems)], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: `Data transaksi berhasil diamankan di Node!`, node: PORT });
    });
});

app.get('/api/transactions', (req, res) => {
    db.query("SELECT * FROM transactions ORDER BY date DESC", (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results.map(tx => ({
            id: tx.id, date: tx.date, total: tx.total,
            previousHash: tx.previous_hash, hash: tx.hash,
            cartItems: JSON.parse(tx.cart_items)
        })));
    });
});

// ROUTE PRODUK
app.get('/api/products', (req, res) => {
    db.query("SELECT * FROM products", (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!results || results.length === 0) return res.json([]);
        res.json(results.map(prod => ({
            id: prod.id, name: prod.name, price: prod.price,
            costPrice: prod.cost_price, category: prod.category, stock: prod.stock, image: prod.image
        })));
    });
});

app.post('/api/products', (req, res) => {
    const { name, price, costPrice, category, stock, image } = req.body;
    db.query("INSERT INTO products (name, price, cost_price, category, stock, image) VALUES (?, ?, ?, ?, ?, ?)", 
    [name, price, costPrice, category, stock, image], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: "Produk berhasil ditambahkan!", id: result.insertId });
    });
});

app.delete('/api/products/:id', (req, res) => {
    db.query('DELETE FROM products WHERE id = ?', [req.params.id], (err) => {
        if (err) return res.status(500).json({ error: 'Gagal menghapus produk' });
        res.json({ message: 'Barang berhasil dihapus dari rak database!' });
    });
});

app.post('/api/checkout', (req, res) => {
    const { cart } = req.body;
    if (!cart || cart.length === 0) return res.status(400).json({ error: "Keranjang belanja masih kosong!" });

    db.beginTransaction((err) => {
        if (err) return res.status(500).json({ error: "Gagal memproses transaksi" });
        let completedQueries = 0, hasError = false;

        cart.forEach((item) => {
            db.query('UPDATE products SET stock = stock - ? WHERE id = ?', [item.quantity, item.id], (error) => {
                if (hasError) return;
                if (error) {
                    hasError = true;
                    return db.rollback(() => res.status(500).json({ error: "Gagal memperbarui stok" }));
                }
                completedQueries++;
                if (completedQueries === cart.length) {
                    db.commit((commitErr) => {
                        if (commitErr) return db.rollback(() => res.status(500).json({ error: "Gagal menyimpan transaksi final" }));
                        res.json({ message: "🛒 Transaksi sukses! Stok rak kelontong otomatis diperbarui." });
                    });
                }
            });
        });
    });
});

app.put('/api/products/:id', (req, res) => {
    const { id } = req.params;
    const { name, price, costPrice, category, stock, image } = req.body;
    db.query("UPDATE products SET name = ?, price = ?, cost_price = ?, category = ?, stock = ?, image = ? WHERE id = ?", 
    [name, price, costPrice, category, stock, image, id], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: "Produk berhasil diperbarui!", updatedId: id });
    });
});

// Server Listen
app.listen(PORT, () => {
    console.log(`Server backend berjalan di port ${PORT}`);
});