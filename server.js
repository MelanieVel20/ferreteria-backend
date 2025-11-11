import express from "express";
import { engine } from "express-handlebars";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { pool } from "./keys.js"; 
import { createServer } from 'http';
import dotenv from "dotenv";
import cors from "cors"; // ← AÑADE ESTO

// Configurar dotenv
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Inicialización
const app = express();

// ✅ CONFIGURAR CORS PARA GITHUB PAGES
app.use(cors({
    origin: [
        'https://melanievel20.github.io',
        'http://localhost:3000',
        'http://localhost:4000'
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

// Middleware para preflight requests
app.options('*', cors());

// ✅ RUTA CORREGIDA - usa ../frontend en lugar de ../../frontend
const viewsPath = join(__dirname, '../frontend/src/views');
app.set('views', viewsPath);

// Configuración de Handlebars
const hbs = engine({
    defaultLayout: false,
    extname: '.hbs',
    helpers: {
        hasProducts: function(productosPorSector, options) {
            return productosPorSector && Object.keys(productosPorSector).length > 0 ? 
                   options.fn(this) : options.inverse(this);
        },
        eq: function(a, b) {
            return a === b;
        }
    }
});

app.engine('.hbs', hbs);
app.set('view engine', '.hbs');

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ 
    limit: '50mb', 
    extended: true 
}));

// ✅ RUTA DE ARCHIVOS ESTÁTICOS CORREGIDA
const assetsPath = join(__dirname, '../frontend/src/assets');
app.use(express.static(assetsPath));

// Agrega esto para debug
console.log('📁 Ruta de vistas:', viewsPath);
console.log('📁 Ruta de assets:', assetsPath);

// RUTAS PÚBLICAS

// Página principal
app.get('/', async (req, res) => {
    try {
        console.log('📦 Obteniendo productos destacados...');
        const result = await pool.query('SELECT * FROM topproductosporsectorconprecio()');
        const productosDestacados = result.rows;
        const productosPorSector = {};
        
        console.log(`✅ ${productosDestacados.length} productos obtenidos`);
        
        if (productosDestacados && productosDestacados.length > 0) {
            productosDestacados.forEach(producto => {
                if (!productosPorSector[producto.sector]) {
                    productosPorSector[producto.sector] = [];
                }
                
                const cantidadVendida = parseFloat(producto.cantidadvendida) || 0;
                
                productosPorSector[producto.sector].push({
                    Sector: producto.sector,
                    Cod_Producto: producto.cod_producto,
                    Nombre_Producto: producto.nombre_producto,
                    CantidadVendida: cantidadVendida,
                    PrecioPromedio: producto.preciopromedio,
                    TotalVendido: producto.totalvendido,
                    Icono: producto.icono,
                    Imagen_URL: producto.imagen_url || null,
                    CantidadVendidaFormatted: cantidadVendida.toFixed(0)
                });
            });
        }

        res.render('index', { 
            title: 'Ferretería Las Brisas de Asososca',
            productosPorSector: productosPorSector || {}
        });
    } catch (err) {
        console.error('❌ Error en página principal:', err);
        res.render('index', { 
            title: 'Ferretería Las Brisas de Asososca',
            productosPorSector: {} 
        });
    }
});

// Catálogo
app.get('/catalogo', async (req, res) => {
    try {
        console.log('📦 Obteniendo productos del catálogo...');
        const query = `
            SELECT 
                p.cod_producto::text as id,
                p.cod_producto::text as codigo,
                p.nombre,
                COALESCE(p.descripcion, 'Producto de calidad') as descripcion,
                COALESCE(p.sector, 'General') as categoria,
                COALESCE(lp.precio, 0) as precio,
                COALESCE(SUM(lp.cantidad_disponible), 0)::integer as stock,
                p.imagen_url as imagen_url  -- ← QUITAR EL COALESCE QUE PONE LA RUTA POR DEFECTO
            FROM 
                producto p
            LEFT JOIN lotes_producto lp ON p.cod_producto = lp.cod_producto
            WHERE 
                p.estado = 'Activo'
            GROUP BY 
                p.cod_producto, p.nombre, p.descripcion, p.sector, p.imagen_url, lp.precio
            ORDER BY 
                p.nombre
        `;
        
        const result = await pool.query(query);
        const productos = result.rows;
        
        console.log(`✅ ${productos.length} productos en catálogo`);
        
        const categoriasResult = await pool.query(
            'SELECT DISTINCT sector as categoria FROM producto WHERE estado = $1 AND sector IS NOT NULL ORDER BY sector',
            ['Activo']
        );
        
        const categorias = categoriasResult.rows.map(row => row.categoria);

        res.render('catalogo', { 
            title: 'Catálogo de Productos',
            productos: productos,
            categorias: categorias,
            searchTerm: '',
            categoriaFilter: ''
        });
    } catch (err) {
        console.error('❌ Error en catálogo:', err);
        res.render('catalogo', { 
            title: 'Catálogo de Productos',
            productos: [],
            categorias: [],
            searchTerm: '',
            categoriaFilter: ''
        });
    }
});

// API para búsqueda en catálogo
app.get('/catalogo/api/buscar', async (req, res) => {
    try {
        const { q, categoria } = req.query;
        let productos = [];

        if (categoria && categoria !== '') {
            const query = `
                SELECT 
                    p.cod_producto::text as id,
                    p.cod_producto::text as codigo,
                    p.nombre,
                    COALESCE(p.descripcion, 'Producto de calidad') as descripcion,
                    COALESCE(p.sector, 'General') as categoria,
                    COALESCE(lp.precio, 0) as precio,
                    COALESCE(SUM(lp.cantidad_disponible), 0)::integer as stock,
                    p.imagen_url as imagen_url  -- ← QUITAR EL COALESCE
                FROM 
                    producto p
                LEFT JOIN lotes_producto lp ON p.cod_producto = lp.cod_producto
                WHERE 
                    p.estado = 'Activo'
                    AND p.sector ILIKE '%' || $1 || '%'
                GROUP BY 
                    p.cod_producto, p.nombre, p.descripcion, p.sector, p.imagen_url, lp.precio
                ORDER BY 
                    p.nombre
            `;
            const result = await pool.query(query, [categoria]);
            productos = result.rows;
        } else if (q && q.trim() !== '') {
            const query = `
                SELECT 
                    p.cod_producto::text as id,
                    p.cod_producto::text as codigo,
                    p.nombre,
                    COALESCE(p.descripcion, 'Producto de calidad') as descripcion,
                    COALESCE(p.sector, 'General') as categoria,
                    COALESCE(lp.precio, 0) as precio,
                    COALESCE(SUM(lp.cantidad_disponible), 0)::integer as stock,
                    p.imagen_url as imagen_url  -- ← QUITAR EL COALESCE
                FROM 
                    producto p
                LEFT JOIN lotes_producto lp ON p.cod_producto = lp.cod_producto
                WHERE 
                    p.estado = 'Activo'
                    AND (
                        p.nombre ILIKE '%' || $1 || '%'
                        OR p.descripcion ILIKE '%' || $1 || '%'
                        OR p.sector ILIKE '%' || $1 || '%'
                    )
                GROUP BY 
                    p.cod_producto, p.nombre, p.descripcion, p.sector, p.imagen_url, lp.precio
                ORDER BY 
                    p.nombre
            `;
            const result = await pool.query(query, [q.trim()]);
            productos = result.rows;
        } else {
            const query = `
                SELECT 
                    p.cod_producto::text as id,
                    p.cod_producto::text as codigo,
                    p.nombre,
                    COALESCE(p.descripcion, 'Producto de calidad') as descripcion,
                    COALESCE(p.sector, 'General') as categoria,
                    COALESCE(lp.precio, 0) as precio,
                    COALESCE(SUM(lp.cantidad_disponible), 0)::integer as stock,
                    p.imagen_url as imagen_url  -- ← QUITAR EL COALESCE
                FROM 
                    producto p
                LEFT JOIN lotes_producto lp ON p.cod_producto = lp.cod_producto
                WHERE 
                    p.estado = 'Activo'
                GROUP BY 
                    p.cod_producto, p.nombre, p.descripcion, p.sector, p.imagen_url, lp.precio
                ORDER BY 
                    p.nombre
            `;
            const result = await pool.query(query);
            productos = result.rows;
        }

        res.json({
            success: true,
            productos: productos,
            count: productos.length
        });
    } catch (err) {
        console.error('❌ Error en búsqueda:', err);
        res.status(500).json({
            success: false,
            message: 'Error al buscar productos',
            productos: []
        });
    }
});

// API para categorías
app.get('/catalogo/api/categorias', async (req, res) => {
    try {
        const categoriasResult = await pool.query(
            'SELECT DISTINCT sector as categoria FROM producto WHERE estado = $1 AND sector IS NOT NULL ORDER BY sector',
            ['Activo']
        );
        
        const categorias = categoriasResult.rows.map(row => row.categoria);

        res.json({
            success: true,
            categorias: categorias
        });
    } catch (err) {
        console.error('❌ Error al obtener categorías:', err);
        res.status(500).json({
            success: false,
            categorias: []
        });
    }
});

// =============================================
// RUTAS DE PROFORMA - DEBEN IR ANTES DEL INICIO
// =============================================

app.post('/api/proforma/crear', async (req, res) => {
    try {
        const { 
            items, 
            cliente, 
            subtotal, 
            descuento = 0, 
            iva = 0, 
            total,
            condiciones_pago = 'Contado',
            observaciones = ''
        } = req.body;

        console.log('📦 Datos recibidos para proforma:', { items, cliente, subtotal, total });

        const client = await pool.connect();
        
        try {
            await client.query('BEGIN');

            // Generar número de proforma
            const numeroProforma = await generarNumeroProforma();
            const validezHasta = new Date();
            validezHasta.setDate(validezHasta.getDate() + 7);

            // 1. Insertar proforma
            const proformaQuery = `
                INSERT INTO proforma (
                    numero_proforma, fecha_emision, validez_hasta,
                    condiciones_pago, observaciones, subtotal, descuento, iva, total,
                    nombre_cliente, telefono_cliente, estado_proforma, cod_venta
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                RETURNING cod_proforma, numero_proforma
            `;

            const proformaValues = [
                numeroProforma,
                new Date(),
                validezHasta,
                condiciones_pago,
                observaciones,
                subtotal,
                descuento,
                iva,
                total,
                cliente.nombre,
                cliente.telefono || '',
                'Pendiente',
                null
            ];

            const proformaResult = await client.query(proformaQuery, proformaValues);
            const { cod_proforma, numero_proforma } = proformaResult.rows[0];

            // 2. Insertar detalles de proforma - CORREGIDO
            const detalleQuery = `
                INSERT INTO detalle_proforma (
                    cod_proforma, cod_producto, cantidad, precio_unitario
                ) VALUES ($1, $2, $3, $4)
            `;

            console.log('📋 Insertando detalles:', items);

            for (const item of items) {
                // VERIFICAR QUE LOS DATOS ESTÉN CORRECTOS
                const cantidad = parseInt(item.cantidad) || parseInt(item.quantity);
                const precio = parseFloat(item.precio) || parseFloat(item.precio_unitario);
                
                console.log(`➡️ Insertando: ${item.nombre} - Cantidad: ${cantidad}, Precio: ${precio}`);
                
                if (!cantidad || cantidad <= 0) {
                    throw new Error(`Cantidad inválida para el producto: ${item.nombre}`);
                }

                await client.query(detalleQuery, [
                    cod_proforma,
                    item.id,
                    cantidad, // Usar cantidad en lugar de quantity
                    precio
                ]);
            }

            await client.query('COMMIT');

            console.log('✅ Proforma creada exitosamente:', numero_proforma);

            res.json({
                success: true,
                proforma: {
                    cod_proforma,
                    numero_proforma,
                    fecha_emision: new Date().toISOString().split('T')[0],
                    validez_hasta: validezHasta.toISOString().split('T')[0],
                    estado_proforma: 'Pendiente',
                    cliente: cliente,
                    total: total
                }
            });

        } catch (error) {
            await client.query('ROLLBACK');
            console.error('❌ Error en transacción:', error);
            throw error;
        } finally {
            client.release();
        }

    } catch (err) {
        console.error('❌ Error creando proforma:', err);
        res.status(500).json({
            success: false,
            message: 'Error al crear la proforma: ' + err.message
        });
    }
});

// Función para generar número de proforma
async function generarNumeroProforma() {
    try {
        const year = new Date().getFullYear();
        const result = await pool.query(
            'SELECT COUNT(*) as count FROM proforma WHERE EXTRACT(YEAR FROM fecha_creacion) = $1',
            [year]
        );
        
        const count = parseInt(result.rows[0].count) + 1;
        return `PROF-${year}-${count.toString().padStart(4, '0')}`;
    } catch (error) {
        console.error('Error generando número de proforma:', error);
        // Fallback: usar timestamp
        return `PROF-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
    }
}

// Ruta para obtener proforma por ID
app.get('/api/proforma/:id', async (req, res) => {
    try {
        const { id } = req.params;

        const proformaQuery = `
            SELECT p.*, 
                   COALESCE(p.nombre_cliente, 'Cliente General') as nombre_cliente,
                   COALESCE(p.telefono_cliente, 'N/A') as telefono_cliente
            FROM proforma p 
            WHERE p.cod_proforma = $1
        `;

        const detallesQuery = `
            SELECT dp.*, p.nombre as nombre_producto, p.descripcion
            FROM detalle_proforma dp
            JOIN producto p ON dp.cod_producto = p.cod_producto
            WHERE dp.cod_proforma = $1
        `;

        const [proformaResult, detallesResult] = await Promise.all([
            pool.query(proformaQuery, [id]),
            pool.query(detallesQuery, [id])
        ]);

        if (proformaResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Proforma no encontrada'
            });
        }

        const proforma = proformaResult.rows[0];
        const detalles = detallesResult.rows;

        res.json({
            success: true,
            proforma: {
                ...proforma,
                detalles: detalles
            }
        });

    } catch (err) {
        console.error('❌ Error obteniendo proforma:', err);
        res.status(500).json({
            success: false,
            message: 'Error al obtener la proforma'
        });
    }
});

// =============================================
// MANEJO DE ERRORES 404 - DEBE IR AL FINAL
// =============================================
app.use((req, res) => {
  console.log(`❌ Ruta no encontrada: ${req.method} ${req.url}`);
  res.status(404).send('Página no encontrada');
});

app.use((err, req, res, next) => {
  console.error('❌ Error del servidor:', err);
  res.status(500).send('Error en el servidor');
});

// =============================================
// INICIO DEL SERVIDOR - DEBE IR AL FINAL
// =============================================

// INICIAR SERVIDOR EN PUERTO 3000 (sin necesidad de admin)
const startServer = () => {
    const httpServer = createServer(app);
    httpServer.listen(PORT, '0.0.0.0', () => {
        console.log(`🚀 Servidor corriendo en puerto ${PORT}`);
    });
};

// Verificar conexión a BD antes de iniciar
const verifyDatabase = async () => {
    try {
        const client = await pool.connect();
        const result = await client.query('SELECT NOW() as time');
        console.log('🗄️  Conectado a Supabase:', result.rows[0].time);
        client.release();
        return true;
    } catch (error) {
        console.error('❌ Error conectando a Supabase:', error.message);
        return false;
    }
};

// Iniciar aplicación
const startApp = async () => {
    console.log('🔄 Iniciando aplicación...');
    
    // Verificar base de datos
    const dbConnected = await verifyDatabase();
    if (!dbConnected) {
        console.log('❌ No se pudo conectar a la base de datos');
        process.exit(1);
    }
    
    // Iniciar servidor
    startServer();
};

startApp();