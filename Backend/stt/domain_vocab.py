"""Domain vocabulary that speech recognition should expect on these calls.

Used to bias recognition (Sarvam keyterms, the Whisper prompt) and to correct
leftover mishearings of place names. Keep it in sync with the agent's inventory.
"""

COMPANY = "Suncity Apartments"
AGENT_NAME = "Priya"

SERVED_CITIES = ("Jaipur", "Jodhpur", "Madurai")

PROJECTS = (
    "Suncity Platinum", "Royal Gardens", "Pink City Apartments", "Sunset Heights", "Desert Bloom",
    "Suncity Palace", "Blue Heaven", "Marwar Residency", "Sun City Central", "Oasis", "Royal Residency",
    "Thar Heights", "Temple View", "Meenakshi Enclave", "Suncity South", "Jasmine Court",
    "Heritage Towers", "Vaigai Greens",
)

TERMS = ("BHK", "1 BHK", "2 BHK", "3 BHK", "lakh", "lakhs", "crore", "EMI", "RERA", "site visit")

# Sarvam accepts up to 50 keyterms of up to 64 characters each.
KEYTERMS = [*SERVED_CITIES, COMPANY, *PROJECTS, *TERMS, AGENT_NAME][:50]

WHISPER_PROMPT = (
    f"A property enquiry call with {COMPANY} about homes in Jaipur, Jodhpur and Madurai. "
    f"Projects: {', '.join(PROJECTS)}. 1 BHK, 2 BHK, 3 BHK, lakhs, crore, EMI, RERA, site visit."
)

# Real places callers may genuinely mention; these must never be "corrected" into a served city.
OTHER_PLACES = (
    "Mathura", "Meerut", "Mumbai", "Bombay", "Delhi", "Noida", "Gurgaon", "Gurugram", "Pune", "Chennai",
    "Madras", "Bangalore", "Bengaluru", "Hyderabad", "Kolkata", "Calcutta", "Ahmedabad", "Surat", "Vadodara",
    "Udaipur", "Ajmer", "Kota", "Bikaner", "Jaisalmer", "Alwar", "Raipur", "Nagpur", "Indore", "Bhopal",
    "Lucknow", "Kanpur", "Patna", "Agra", "Varanasi", "Jalandhar", "Chandigarh", "Zirakpur", "Mohali",
    "Coimbatore", "Trichy", "Salem", "Tirunelveli", "Kochi", "Mysore", "Mangalore", "Goa", "Nashik",
    "Jammu", "Dehradun", "Guwahati", "Bhubaneswar", "Visakhapatnam", "Vijayawada", "Thane", "Navi Mumbai",
)

# Common spellings the recognizer produces for our own names.
PHRASE_FIXES = {
    "sun city apartments": "Suncity Apartments",
    "sun city platinum": "Suncity Platinum",
    "sun city palace": "Suncity Palace",
    "sun city south": "Suncity South",
}
