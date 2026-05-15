require("dotenv").config();
const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = 3000;
const DB_FILE = path.join(__dirname, "database.json");

app.use(cors());
app.use(bodyParser.json());
app.use(express.static(__dirname)); // Serve static files

// Helper: Read DB
const readDb = () => {
  try {
    const data = fs.readFileSync(DB_FILE, "utf8");
    return JSON.parse(data);
  } catch (err) {
    return { cars: [], users: [], admins: [] };
  }
};

// Helper: Write DB
const writeDb = (data) => {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
};

// Routes

// Get All Approved Cars
app.get("/api/cars", (req, res) => {
  const db = readDb();
  res.json(db.cars.filter(c => c.status === 'approved'));
});

// Get All Approved Parts
app.get("/api/parts", (req, res) => {
  const db = readDb();
  res.json((db.parts || []).filter(p => p.status === 'approved'));
});

// Get All Inventory (Admin)
app.get("/api/admin/inventory", (req, res) => {
  const db = readDb();
  res.json({
    cars: db.cars,
    parts: db.parts || []
  });
});

// Get Single Car
app.get("/api/cars/:id", (req, res) => {
  const db = readDb();
  const car = db.cars.find((c) => c.id === parseInt(req.params.id));
  if (car) res.json(car);
  else res.status(404).json({ message: "Car not found" });
});

// Add Car (Public/Seller - Starts as Pending)
app.post("/api/cars", (req, res) => {
  const db = readDb();
  const newCar = req.body;
  newCar.id = Date.now(); 
  newCar.status = newCar.status || 'pending'; // Default to pending if not specified by a trusted source
  db.cars.push(newCar);
  writeDb(db);
  res.status(201).json(newCar);
});

// Approve Item (Admin)
app.patch("/api/approve/:id", (req, res) => {
  const db = readDb();
  const id = parseInt(req.params.id);
  
  let item = db.cars.find(c => c.id === id);
  if (!item && db.parts) {
      item = db.parts.find(p => p.id === id);
  }

  if (item) {
    item.status = 'approved';
    writeDb(db);
    res.json({ success: true, message: "Item approved", item });
  } else {
    res.status(404).json({ message: "Item not found" });
  }
});

// Delete Car (Admin)
app.delete("/api/cars/:id", (req, res) => {
  const db = readDb(); // Read fresh DB inside route to avoid stale data
  const id = parseInt(req.params.id);
  const initialLength = db.cars.length;
  db.cars = db.cars.filter((c) => c.id !== id);

  if (db.cars.length < initialLength) {
    writeDb(db);
    res.json({ message: "Car deleted" });
  } else {
    res.status(404).json({ message: "Car not found" });
  }
});

// Login
// Login
app.post("/api/login", (req, res) => {
  const { username, password } = req.body;
  const db = readDb();

  // Check admins
  const admin = db.admins.find(
    (u) => u.username === username && u.password === password,
  );
  if (admin) {
    return res.json({
      success: true,
      token: "admin-token-123",
      role: "admin",
      username: admin.username,
    });
  }

  // Check users
  const user = db.users.find(
    (u) => u.username === username && u.password === password,
  );
  if (user) {
    return res.json({
      success: true,
      token: "user-token-" + Date.now(),
      role: "user",
      username: user.username,
    });
  }

  res.status(401).json({ success: false, message: "Invalid credentials" });
});

// Register
app.post("/api/register", (req, res) => {
  const { fullName, email, username, password } = req.body;
  const db = readDb();

  // Check if user exists
  if (db.users.find((u) => u.username === username || u.email === email)) {
    return res
      .status(400)
      .json({ success: false, message: "Username or Email already exists" });
  }

  const newUser = {
    id: Date.now(),
    fullName,
    email,
    username,
    password,
    role: "user",
  };

  db.users.push(newUser);
  writeDb(db);

  res.json({ success: true, message: "Registration successful" });
});

// Gemini AI Chatbot
const { GoogleGenerativeAI } = require("@google/generative-ai");
const API_KEY = process.env.API_KEY;
const genAI = new GoogleGenerativeAI(API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

app.post("/api/chat", async (req, res) => {
  try {
    const { message } = req.body;
    const db = readDb();
    
    // AI Attempt
    try {
        const chat = model.startChat({
          history: [
            {
              role: "user",
              parts: [{ text: "You are the head sales expert for 'Car Craze'. Use the inventory (Tesla, Porsche, BMW, Mercedes) to help users. Keep it short and professional." }],
            },
            {
              role: "model",
              parts: [{ text: "Hello! I am the Car Craze expert. How can I assist you with our luxury inventory today?" }],
            },
          ],
        });

        const result = await chat.sendMessage(message);
        const response = await result.response;
        return res.json({ reply: response.text() });
    } catch (aiError) {
        console.error("AI Quota Limit, using Dynamic Expert Search:", aiError.message);
        
        const query = message.toLowerCase();
        let suggestions = [];
        let matchingContext = "our premium collection";

        // 1. Dynamic Check for Brands (Tesla, Porsche, etc.)
        const brands = [...new Set(db.cars.map(c => c.brand.toLowerCase()))];
        const matchedBrand = brands.find(b => query.includes(b));
        
        // 2. Dynamic Check for Types (SUV, Sports, etc.)
        const types = [...new Set(db.cars.map(c => c.type.toLowerCase()))];
        const matchedType = types.find(t => query.includes(t));

        if (matchedBrand) {
            suggestions = db.cars.filter(c => c.brand.toLowerCase() === matchedBrand);
            matchingContext = `our ${matchedBrand.toUpperCase()} lineup`;
        } else if (matchedType) {
            suggestions = db.cars.filter(c => c.type.toLowerCase() === matchedType);
            matchingContext = `${matchedType} models`;
        } else if (query.includes('fast') || query.includes('performance') || query.includes('speed')) {
            suggestions = db.cars.filter(c => c.type === 'Sports' || c.type === 'Coupe');
            matchingContext = "high-performance machines";
        } else if (query.includes('family') || query.includes('space')) {
            suggestions = db.cars.filter(c => c.type === 'SUV');
            matchingContext = "family-friendly SUVs";
        } else {
            // Default to newest arrivals
            suggestions = db.cars.slice(0, 3);
        }

        // Search parts if car search dry or "part" mentioned
        if (query.includes('part') || (suggestions.length === 0 && db.parts)) {
            const partSuggestions = db.parts.slice(0, 2).map(p => `• ${p.name} ($${p.price})`);
            suggestions = suggestions.slice(0, 2).map(c => `• ${c.title} ($${c.price.toLocaleString()})`).concat(partSuggestions);
        } else {
            suggestions = suggestions.slice(0, 3).map(c => `• ${c.title} ($${c.price.toLocaleString()})`);
        }

        return res.json({ 
            reply: `As the Car Craze expert, I've searched our live inventory for you! Based on your request for ${matchingContext}, here are my top picks:\n\n` + 
                   suggestions.join('\n') + 
                   `\n\nWould you like to see more details on the Buy page, or are you looking for something else?` 
        });
    }
  } catch (error) {
    console.error("Chat Router Error:", error);
    res.json({ reply: "Welcome to Car Craze! I'm currently assisting multiple customers, but I encourage you to explore our premium collection in the 'Buy' and 'Car Parts' sections." });
  }
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
