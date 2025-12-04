const express = require('express')
const app = express()
require('dotenv').config()
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const cors = require('cors')
const port = process.env.PORT || 3000
const stripe = require('stripe')(process.env.STRIPE_PAYMENT_SECRET)

// firebase Admin
const admin = require("firebase-admin");



const decoded = Buffer.from(process.env.FIREBASE_SERVICE_KEY, 'base64').toString('utf8')
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});





const crypto = require("crypto");
const { count } = require('console');

function generateTrackingId() {
  const prefix = "PRCL"; // your brand prefix
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, ""); // YYYYMMDD
  const random = crypto.randomBytes(3).toString("hex").toUpperCase(); // 6-char random hex

  return `${prefix}-${date}-${random}`;
}


//mideleware
app.use(express.json())
app.use(cors())

//verify token
const verifyFbtoken = async (req, res, next) => {
  const authorization = req.headers.authorization


  if (!authorization) {
    return res.status(401).send({ message: 'unauthorized access' })
  }

  try {
    const token = authorization.split(' ')[1]
    const decoded = await admin.auth().verifyIdToken(token)
    req.decoded_email = decoded.email

    next()
  }
  catch (err) {
    return res.status(401).send({ message: "Invalid token", error: err.message })
  }



}


// mongodb uri
const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@first-mongobd-porject.tmjl5yc.mongodb.net/?appName=first-mongobd-porject`;


// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});


async function run() {
  try {
    // Connect the client to the server	(optional starting in v4.7)
    await client.connect();

    const db = client.db("module_60");
    const parcellsCollection = db.collection("parcells");
    const paymentcollection = db.collection('payment')
    const usercollection = db.collection('users')
    const ridercollection = db.collection('riders')
    const trackingcollection = db.collection('tracking')

    // admin midleware
    const adminmidlware = async (req, res, next) => {
      const email = req.decoded_email
      const user = await usercollection.findOne({ email })
      if (!user || user.role !== 'admin') {
        return res.status(403).send({ message: 'Access Forbidden' });
      }
      next()
    }

    const logTracking = async (trackingId, status) => {
      const log = {
        trackingId,
        status,
        details: status.split('-').join(' '),
        createdAt: new Date()
      }
      const result = await trackingcollection.insertOne(log)
      return result
    }



    // users related api
    app.post('/users', async (req, res) => {
      const userinfo = req.body
      userinfo.role = 'user';
      userinfo.createdAt = new Date()
      const email = userinfo.email
      const userExist = await usercollection.findOne({ email })

      if (userExist) {
        return res.send({ message: 'user already exist' })
      }

      const result = await usercollection.insertOne(userinfo)
      res.send(result)
    })

    // users get
    app.get('/users', async (req, res) => {
      const search = req.query.search.replace(/\s+/g, '')
      const query = {}
      if (search) {
        query.$or = [
          { displayName: { $regex: search, $options: "i" } }, // case-insensitive match name
          { email: { $regex: search, $options: "i" } }        // case-insensitive match email
        ];
      }
      const result = await usercollection.find(query).toArray()
      res.send(result)
    })

    // user role update
    app.patch('/users/:id', verifyFbtoken, adminmidlware, async (req, res) => {
      const roleinfo = req.body
      const id = req.params.id
      const query = { _id: new ObjectId(id) }
      const updateinfo = {
        $set: {
          role: roleinfo.role
        }
      }
      const result = await usercollection.updateOne(query, updateinfo)
      res.send(result)
    })

    app.get('/users/:email/role', async (req, res) => {
      const email = req.params.email
      const user = await usercollection.findOne({ email })
      res.send({ role: user?.role || 'user' })
    })

    // parcels api

    //percel get by email
    app.get('/parcels', async (req, res) => {
      const { email, daliveryStatus } = req.query
      const query = {}

      if (email) {
        query.Senderemail = email
      }
      if (daliveryStatus) {
        query.daliveryStatus = daliveryStatus
      }

      const cursor = parcellsCollection.find(query).sort({ createdAt: -1 })
      const result = await cursor.toArray()
      res.send(result)
    })

    app.get('/asignedpercel/rider', async (req, res) => {
      const { riderEmail, daliveryStatus } = req.query
      const query = {}
      if (riderEmail) {
        query.riderEmail = riderEmail
      }
      if (daliveryStatus !== 'parcel_delivered') {
        query.daliveryStatus = { $nin: ['parcel_delivered'] }
      }
      else {
        query.daliveryStatus = daliveryStatus
      }
      const result = await parcellsCollection.find(query).toArray()
      res.send(result)
    })

    // parcel delivery status by stats
    app.get('/parcels/deliveryStatus/stats', async (req, res) => {
      const pipeline = [

        {
          $group: {
            _id: '$daliveryStatus',
            count: { $sum: 1 },

          }
        },
        {

          $project: {
            status: '$_id',
            count: 1,
          }
        },


      ];
      const result = await parcellsCollection.aggregate(pipeline).toArray()
      res.send(result)
    })




    // parcel post
    app.post('/parcels', async (req, res) => {
      const data = req.body
      const trackingId = generateTrackingId()
      data.createdAt = new Date()
      data.trackingId = trackingId
      logTracking(trackingId, 'parcel_created')
      const result = await parcellsCollection.insertOne(data)
      res.send(result)
    })

    app.patch('/parcels/:id', async (req, res) => {
      const { parcelId, riderName, riderEmail, riderId, trackingId } = req.body
      // update parcel info
      const id = req.params.id
      const query = { _id: new ObjectId(id) }
      const updateone = {
        $set: {
          daliveryStatus: 'driver-assigned',
          riderId: riderId,
          riderName: riderName,
          riderEmail: riderEmail

        }
      }
      const result = await parcellsCollection.updateOne(query, updateone)

      // update rider info
      const riderQuery = { _id: new ObjectId(riderId) }
      const updateRIder = {
        $set: {

          workStatus: 'in_delivery'
        }
      }
      const riderResult = await ridercollection.updateOne(riderQuery, updateRIder)
      logTracking(trackingId, 'driver-assigned')
      res.send(riderResult)
    })

    app.patch('/parcels/:id/status', async (req, res) => {
      const { daliveryStatus, riderId, trackingId } = req.body
      const id = req.params.id
      const query = { _id: new ObjectId(id) }
      const updateStatus = {
        $set: {

          daliveryStatus: daliveryStatus

        }
      }

      if (daliveryStatus === 'parcel_delivered') {
        const riderQuery = { _id: new ObjectId(riderId) }
        const updateRIder = {
          $set: {

            workStatus: 'available'
          }
        }
        const riderResult = await ridercollection.updateOne(riderQuery, updateRIder)
      }



      const result = await parcellsCollection.updateOne(query, updateStatus)
      logTracking(trackingId, daliveryStatus,)
      res.send(result)
    })

    //parcel delete
    app.delete('/parcelDelete/:id', async (req, res) => {
      const id = req.params.id
      const query = { _id: new ObjectId(id) }
      const result = await parcellsCollection.deleteOne(query)
      res.send(result)
    })
    // parcel payment page
    app.get('/parcelPayment/:id', async (req, res) => {
      const id = req.params.id
      const query = { _id: new ObjectId(id) }
      const result = await parcellsCollection.findOne(query)
      res.send(result)
    })

    //payment korar jnno 
    app.post('/create-checkout-session', async (req, res) => {
      const paymentinfo = req.body
      const amount = Number(paymentinfo.cost) * 100 //aikhane amount poisha hishav hoi tai 100 dia ghun
      const session = await stripe.checkout.sessions.create({
        line_items: [
          {

            price_data: {
              currency: 'BDT',
              unit_amount: amount,
              product_data: {
                name: paymentinfo.ParcelName,
              }
            },

            quantity: 1,
          },
        ],
        customer_email: paymentinfo.Senderemail,
        mode: 'payment',
        metadata: {
          parcelId: paymentinfo.parcelId,
          ParcelName: paymentinfo.ParcelName,
          trackingId: paymentinfo.trackingId
        },
        success_url: `${process.env.SITE_DOMAIN}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.SITE_DOMAIN}/dashboard/payment-cancelled`,
      });
      console.log(session)
      res.send({ url: session.url })
    })

    //payment successful
    app.patch('/payment-success', async (req, res) => {
      const sessionId = req.query.session_id
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      console.log('session data', session)

      const transactionId = session.payment_intent;
      const query = { transactionId: transactionId }
      const paymentExist = await paymentcollection.findOne(query)
      if (paymentExist) {
        return res.send({ message: 'payment already done', transactionId, trackingId: paymentExist.trackingId })
      }



      const trackingid = session.metadata.trackingId
      if (session.payment_status === 'paid') {
        const id = session.metadata.parcelId
        const query = { _id: new ObjectId(id) }
        const update = {
          $set: {
            paymentStatus: 'paid',
            daliveryStatus: 'pending-pickup',

          }
        }
        const result = await parcellsCollection.updateOne(query, update)
        // payment history
        const paymentHistory = {
          amount: session.amount_total / 100, // total amount k 100 dia ghun kore poisha kora hoichilo akhon amr ui te dekhanr jonno 100 dia bag kore tk kora hoi
          currency: session.currency,
          customerEmail: session.customer_email,
          parcelId: session.metadata.parcelId,
          ParcelName: session.metadata.ParcelName,
          transactionId: session.payment_intent,
          paymentStatus: session.payment_status,
          trackingId: trackingid,
          paidAt: new Date()

        }
        if (session.payment_status === 'paid') {
          const resultPayment = await paymentcollection.insertOne(paymentHistory)

          logTracking(trackingid, 'pending-pickup')

          return res.send({ success: true, modifyParcel: result, paymentInfo: resultPayment, trackingId: trackingid, transactionId: session.payment_intent, })
        }

      }
      return res.send({ success: false })
    })

    app.get('/payments', verifyFbtoken, async (req, res) => {

      const email = req.query.email
      const query = {}
      if (email) {
        query.customerEmail = email
        if (email !== req.decoded_email) {
          return res.status(403).send({ message: 'forbiden' })
        }
      }
      const result = await paymentcollection.find(query).toArray()
      res.send(result)

    })

    // riders related api

    // rider complete delivery aita ui te dekhano hoi nai

    app.get('/riders/delivery-per-day', async (req, res) => {
      const email = req.query.email;
      // aggregate on parcel
      const pipeline = [
        {
          $match: {
            riderEmail: email,
            deliveryStatus: "parcel_delivered"
          }
        },
        {
          $lookup: {
            from: "trackings",
            localField: "trackingId",
            foreignField: "trackingId",
            as: "parcel_trackings"
          }
        },
        {
          $unwind: "$parcel_trackings"
        },
        {
          $match: {
            "parcel_trackings.status": "parcel_delivered"
          }
        },
        {
          // convert timestamp to YYYY-MM-DD string
          $addFields: {
            deliveryDay: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$parcel_trackings.createdAt"
              }
            }
          }
        },
        {
          // group by date
          $group: {
            _id: "$deliveryDay",
            deliveredCount: { $sum: 1 }
          }
        }
      ];

      const result = await parcelsCollection.aggregate(pipeline).toArray();
      res.send(result);
    })



    app.post('/riders', async (req, res) => {
      const riderinfo = req.body
      riderinfo.status = 'pending';
      riderinfo.createdAt = new Date()
      const email = riderinfo.email
      // const userExist = await usercollection.findOne({ email })

      // if (userExist) {
      //   return res.send({ message: 'user already exist' })
      // }

      const result = await ridercollection.insertOne(riderinfo)
      res.send(result)
    })

    // riders request status

    app.get('/riders', async (req, res) => {


      const { workStatus, status, district } = req.query

      const query = {}
      if (status) {
        query.status = status

      }
      if (workStatus) {
        query.workStatus = workStatus

      }
      if (district) {
        query.selectDistrict = district

      }
      const result = await ridercollection.find(query).toArray()
      res.send(result)
      console.log(district)

    })
    /// riders status update
    app.patch('/riders/:id', verifyFbtoken, adminmidlware, async (req, res) => {
      const status = req.body.status
      const id = req.params.id
      const query = { _id: new ObjectId(id) }
      const updateStatus = {
        $set: {
          status: status,
          workStatus: 'available'
        }
      }
      const result = await ridercollection.updateOne(query, updateStatus)

      if (status === 'approved') {
        const email = req.body.email
        const query = { email }
        const updateuser = {
          $set: {
            role: 'rider'
          }
        }
        const result = await usercollection.updateOne(query, updateuser)
      }


      res.send(result)

    })

    //tracking related api
    app.get('/trackings/:trackingId/logs', async (req, res) => {
      const trackingId = req.params.trackingId
      const query = { trackingId }
      const result = await trackingcollection.find(query).toArray()
      res.send(result)
    })


    // Send a ping to confirm a successful connection
    // await client.db("admin").command({ ping: 1 });
    // console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);



app.get('/', (req, res) => {
  res.send('Hello World!')
})

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`)
})
